import { test, expect } from 'claude-code/testing'
import { memoryFs } from '../src/io/fs-like'
import type { FsLike } from '../src/io/fs-like'
import { createStorage } from '../src/io/storage'
import { defaultConfig, emptyState } from '../src/core/validate'
import { premadePlan } from '../src/core/plans'
import { dayKey } from '../src/core/day'
import type { HistoryEvent } from '../src/core/types'

// Type-level check: the real `$.fs` is assignable to FsLike (never called at runtime).
type RealFs = import('claude-code').EngineInterface['fs']
export const _fsCheck = (fs: RealFs): FsLike => fs

const HOME = '/home/u'
const NOW = new Date(2026, 11, 8, 12, 0).getTime()
const clock = { now: () => NOW }
const cfg = defaultConfig()
const today = dayKey(NOW, cfg.dayStartsAtHour)

test('first run: isFirstRun true, loadConfig returns defaults', async () => {
  const s = createStorage(memoryFs(), HOME, clock)
  expect(await s.isFirstRun()).toBe(true)
  expect(await s.loadConfig()).toEqual({ config: defaultConfig(), trusted: false, broken: false })
  expect(s.dir).toBe('/home/u/.claude-workout')
})

test('config and plan round trip; isFirstRun flips', async () => {
  const fs = memoryFs()
  const s = createStorage(fs, HOME, clock)
  const c = { ...cfg, snoozeMinutes: 7 }
  await s.saveConfig(c)
  expect(await s.isFirstRun()).toBe(false)
  expect((await s.loadConfig()).config.snoozeMinutes).toBe(7)
  const p = premadePlan(cfg.goal, cfg.level, cfg.limits)
  expect((await s.loadPlan(cfg, true)).notice).toBe(null)
  await s.savePlan(p)
  expect(await s.loadPlan(cfg, true)).toEqual({ plan: p, notice: null })
})

test('corrupt files fall back', async () => {
  const fs = memoryFs()
  const d = `${HOME}/.claude-workout`
  fs.files.set(`${d}/config.json`, '{')
  fs.files.set(`${d}/plan.json`, '{"exercises":[]}')
  fs.files.set(`${d}/state.json`, '"x"')
  const s = createStorage(fs, HOME, clock)
  expect(await s.loadConfig()).toEqual({ config: defaultConfig(), trusted: false, broken: true })
  const r = await s.loadPlan(cfg, true)
  expect(r.plan).toEqual(premadePlan(cfg.goal, cfg.level, cfg.limits))
  expect(r.notice).toBe('plan.json was invalid — using the premade plan')
  expect(await s.loadState(cfg)).toEqual(emptyState(today))
  fs.files.set(`${d}/plan.json`, 'not json')
  expect((await s.loadPlan(cfg, true)).notice).toBe('plan.json was invalid — using the premade plan')
})

test('mutateState creates from empty, null skips the write', async () => {
  const fs = memoryFs()
  const s = createStorage(fs, HOME, clock)
  expect(await s.stateVersion()).toBe(0)
  expect(await s.mutateState(cfg, () => null)).toBe(null)
  expect(fs.files.size).toBe(0)
  const r = await s.mutateState(cfg, (st) => ({ state: { ...st, resolvedToday: 3 }, result: 'ok' }))
  expect(r).toBe('ok')
  expect((await s.loadState(cfg)).resolvedToday).toBe(3)
  expect(await s.stateVersion()).toBeGreaterThan(0)
})

test('mutateState retries on a conflicting write', async () => {
  const fs = memoryFs()
  const a = createStorage(fs, HOME, clock)
  const b = createStorage(fs, HOME, clock)
  await a.mutateState(cfg, (st) => ({ state: st, result: 0 }))
  let bumped = false
  fs.beforeWrite = () => {
    if (bumped) return
    bumped = true
    // another tab sneaks in a write between our stat and our write
    void fs.write(`${a.dir}/state.json`, JSON.stringify({ ...emptyState(today), resolvedToday: 5 }))
  }
  let calls = 0
  const r = await b.mutateState(cfg, (st) => {
    calls++
    return { state: { ...st, resolvedToday: st.resolvedToday + 1 }, result: 'x' }
  })
  expect(r).toBe('x')
  expect(calls).toBe(2)
  expect((await a.loadState(cfg)).resolvedToday).toBe(6)
})

test('mutateState gives up after 5 attempts', async () => {
  const fs = memoryFs()
  const s = createStorage(fs, HOME, clock)
  fs.beforeWrite = (p) => { void fs.write(p, '{}') }
  let calls = 0
  await expect(s.mutateState(cfg, (st) => { calls++; return { state: st, result: 1 } }))
    .rejects.toThrow('state.json: too many concurrent writers')
  expect(calls).toBe(5)
})

test('mutateState treats ELOCKED as a failed attempt', async () => {
  const fs = memoryFs()
  const real = fs.write
  let first = true
  fs.write = ((p: string, d: string, o?: { ifVersion: number }) => {
    if (o && first) { first = false; return Promise.reject(Object.assign(new Error('ELOCKED'), { code: 'ELOCKED' })) }
    return o ? real(p, d, o) : real(p, d)
  }) as FsLike['write']
  const s = createStorage(fs, HOME, clock)
  let calls = 0
  await s.mutateState(cfg, (st) => { calls++; return { state: st, result: 1 } })
  expect(calls).toBe(2)
})

const ev = (t: number, day: string): HistoryEvent => ({ t, day, action: 'done' })

test('appendHistory concurrent from two storages keeps both lines', async () => {
  const fs = memoryFs()
  const a = createStorage(fs, HOME, clock)
  const b = createStorage(fs, HOME, clock)
  await Promise.all([a.appendHistory([ev(1, '2026-12-08')]), b.appendHistory([ev(2, '2026-12-08')])])
  const all = await a.readHistory()
  expect(all.map((e) => e.t).sort()).toEqual([1, 2])
  await a.appendHistory([])
  expect((await a.readHistory()).length).toBe(2)
})

test('readHistory skips a broken line and filters by day', async () => {
  const fs = memoryFs()
  const s = createStorage(fs, HOME, clock)
  fs.files.set(`${s.dir}/history-2026-12.jsonl`,
    [JSON.stringify(ev(1, '2026-12-01')), '{broken', '', '{"t":"x","day":"d","action":"a"}', JSON.stringify(ev(2, '2026-12-05'))].join('\n') + '\n')
  expect((await s.readHistory()).map((e) => e.t)).toEqual([1, 2])
  expect((await s.readHistory('2026-12-05')).map((e) => e.t)).toEqual([2])
})

test('history rotates by month and readHistory spans files', async () => {
  const fs = memoryFs()
  const s = createStorage(fs, HOME, clock)
  await s.appendHistory([ev(1, '2026-11-30'), ev(2, '2026-12-01')])
  expect(fs.files.has(`${s.dir}/history-2026-11.jsonl`)).toBe(true)
  expect(fs.files.has(`${s.dir}/history-2026-12.jsonl`)).toBe(true)
  expect((await s.readHistory('2026-11-01')).map((e) => e.t)).toEqual([1, 2])
  expect((await s.readHistory('2026-12-01')).map((e) => e.t)).toEqual([2])
  expect((await s.readHistory()).length).toBe(2)
})

test('a failed read never leads to an overwrite', async () => {
  const fs = memoryFs()
  const s = createStorage(fs, HOME, clock)
  fs.files.set(`${s.dir}/state.json`, JSON.stringify({ ...emptyState(today), resolvedToday: 4 }))
  fs.files.set(`${s.dir}/history-2026-12.jsonl`, JSON.stringify(ev(1, '2026-12-01')) + '\n')
  const before = new Map(fs.files)
  fs.read = () => Promise.reject(Object.assign(new Error('read failed: EIO'), { code: 'EIO' }))
  await expect(s.mutateState(cfg, (st) => ({ state: st, result: 1 }))).rejects.toThrow('EIO')
  await expect(s.appendHistory([ev(2, '2026-12-02')])).rejects.toThrow('EIO')
  expect(fs.files).toEqual(before)
})

test('memoryFs seeded files have a consistent version', async () => {
  const fs = memoryFs()
  const s = createStorage(fs, HOME, clock)
  const p = `${s.dir}/state.json`
  fs.files.set(p, JSON.stringify({ ...emptyState(today), resolvedToday: 2 }))
  expect((await fs.write(p, 'x', { ifVersion: 0 })).isSet).toBe(false)
  expect(await s.mutateState(cfg, (st) => ({ state: { ...st, resolvedToday: 3 }, result: 'ok' }))).toBe('ok')
  expect((await s.loadState(cfg)).resolvedToday).toBe(3)
})

// ---------- config.json edits reach the plan (item: level/goal/limits edits) ----------

const planPath = `${HOME}/.claude-workout/plan.json`
const CUSTOM_NOTICE = "Your custom plan doesn't fit your limits — run /workout setup"

test('premade plan follows config goal, level and limits edits, and is saved', async () => {
  const fs = memoryFs()
  const s = createStorage(fs, HOME, clock)
  await s.savePlan(premadePlan('general-fitness', 'beginner', []))
  for (const edit of [
    { goal: 'build-muscle' as const }, { level: 'advanced' as const }, { limits: ['no-floor' as const] },
  ]) {
    const c = { ...cfg, ...edit }
    const r = await s.loadPlan(c, true)
    expect(r).toEqual({ plan: premadePlan(c.goal, c.level, c.limits), notice: null })
    expect(JSON.parse(fs.files.get(planPath)!)).toEqual(premadePlan(c.goal, c.level, c.limits))
    await s.savePlan(premadePlan('general-fitness', 'beginner', []))
  }
  // matching config: no rewrite
  const v = fs.versions.get(planPath)
  expect((await s.loadPlan(cfg, true)).notice).toBe(null)
  expect(fs.versions.get(planPath)).toBe(v)
})

test('custom plan: amounts use config.level (file keeps its level); limits it breaks give a notice', async () => {
  const fs = memoryFs()
  const s = createStorage(fs, HOME, clock)
  const custom = { ...premadePlan('build-muscle', 'beginner', []), source: 'custom' as const }
  await s.savePlan(custom)
  const r = await s.loadPlan({ ...cfg, goal: 'build-muscle', level: 'advanced' }, true)
  expect(r.notice).toBe(null)
  expect(r.plan.level).toBe('advanced')
  expect(r.plan.exercises).toEqual(custom.exercises)
  expect(JSON.parse(fs.files.get(planPath)!).level).toBe('beginner')
  // limits the plan does not fit: kept, with a notice
  const lim = await s.loadPlan({ ...cfg, goal: 'build-muscle', limits: ['no-floor'] }, true)
  expect(lim.plan.source).toBe('custom')
  expect(lim.plan.exercises).toEqual(custom.exercises)
  expect(lim.notice).toBe(CUSTOM_NOTICE)
})

// ---------- strict history reads ----------

test('readHistory strict: only a missing file/dir is empty; any other failure throws', async () => {
  const fs = memoryFs()
  const s = createStorage(fs, HOME, clock)
  expect(await s.readHistory(undefined, { strict: true })).toEqual([]) // no dir yet: ENOENT
  fs.files.set(`${s.dir}/history-2026-12.jsonl`, JSON.stringify(ev(1, '2026-12-01')) + '\n')
  expect((await s.readHistory(undefined, { strict: true })).length).toBe(1)
  const eio = () => Promise.reject(Object.assign(new Error('read failed: EIO'), { code: 'EIO' }))
  const realRead = fs.read, realList = fs.list
  fs.read = eio
  await expect(s.readHistory(undefined, { strict: true })).rejects.toThrow('EIO')
  expect(await s.readHistory()).toEqual([]) // lenient
  fs.read = realRead
  fs.list = eio
  await expect(s.readHistory('2026-12-01', { strict: true })).rejects.toThrow('EIO')
  expect(await s.readHistory()).toEqual([])
  fs.list = realList
})
