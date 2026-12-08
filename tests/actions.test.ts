import { test, expect } from 'claude-code/testing'
import { memoryFs } from '../src/io/fs-like'
import type { MemoryFs } from '../src/io/fs-like'
import { createStorage } from '../src/io/storage'
import { defaultConfig, emptyState } from '../src/core/validate'
import { premadePlan } from '../src/core/plans'
import { dayKey } from '../src/core/day'
import { done, skip, snooze, drinkWater, pause, resume, onPrompt, trySurface, rollState } from '../src/app/actions'
import type { Ctx } from '../src/app/actions'
import type { Config, Pending, State } from '../src/core/types'

const HOME = '/home/u'
const NOW = new Date(2026, 11, 8, 12, 0).getTime()
const cfg: Config = defaultConfig()
const plan = premadePlan(cfg.goal, cfg.level, cfg.limits)
const today = dayKey(NOW, cfg.dayStartsAtHour)

function setup(now = NOW, config: Config = cfg) {
  const fs = memoryFs()
  const mk = (): Ctx => ({ storage: createStorage(fs, HOME, { now: () => now }), config, configTrusted: true, plan, now })
  return { fs, a: mk(), b: mk() }
}
const pendingOf = (id = 'x', group: Pending['group'] = 'push'): Pending =>
  ({ exerciseId: id, group, amount: 10, unit: 'reps', shownAt: NOW - 1000, snoozedUntil: null })
async function seed(ctx: Ctx, patch: Partial<State>) {
  await ctx.storage.mutateState(ctx.config, (s) => ({ state: { ...emptyState(s.day), ...patch }, result: null }))
}
const events = (ctx: Ctx) => ctx.storage.readHistory()
/** Bump state.json's version before the first conditional write(s) are evaluated, so they lose the CAS. Returns hook-call counter. */
function forceConflict(fs: MemoryFs, times = 1) {
  const c = { calls: 0, bumped: 0 }
  fs.beforeWrite = (p) => {
    if (!p.endsWith('/state.json')) return
    c.calls++
    if (c.bumped < times) { c.bumped++; void fs.write(p, fs.files.get(p) ?? '') }
  }
  return c
}

test('concurrent done counts once', async () => {
  const { fs, a, b } = setup()
  const p = pendingOf(plan.exercises[0]!.id, plan.exercises[0]!.group)
  await seed(a, { day: today, pending: p })
  const hook = forceConflict(fs, 2)
  const r = await Promise.all([done(a, p.exerciseId), done(b, p.exerciseId)])
  expect(hook.calls).toBeGreaterThan(2) // at least one retry happened
  expect(r.filter(Boolean).length).toBe(1)
  const s = await a.storage.loadState(cfg)
  expect(s.resolvedToday).toBe(1)
  expect(s.pending).toBe(null)
  expect(s.doneByGroup[p.group]).toBe(1)
  expect(s.lastGroup).toBe(p.group)
  expect(s.lastDoneAt[p.exerciseId]).toBe(NOW)
  expect((await events(a)).filter((e) => e.action === 'done').length).toBe(1)
})

test('done on a non-matching pending is a no-op; a snoozed set can be done early', async () => {
  const { a } = setup()
  await seed(a, { day: today, pending: pendingOf('x') })
  expect(await done(a, 'other')).toBe(false)
  await snooze(a, 'x')
  expect(await snooze(a, 'x')).toBe(false) // already snoozed
  expect(await done(a, 'x')).toBe(true)
  const s = await a.storage.loadState(cfg)
  expect(s.resolvedToday).toBe(1)
  expect(s.pending).toBe(null)
})

test('a snoozed set can be skipped early', async () => {
  const { a } = setup()
  await seed(a, { day: today, pending: pendingOf('x'), lastResolvedAt: NOW - 1000 })
  await snooze(a, 'x')
  expect(await skip(a, 'x')).toBe(true)
  const s = await a.storage.loadState(cfg)
  expect(s.pending).toBe(null)
  expect((await events(a)).map((e) => e.action)).toEqual(['snooze', 'skip'])
})

test('only one tab surfaces', async () => {
  const { fs, a, b } = setup()
  await seed(a, { day: today, lastResolvedAt: NOW - 60 * 60_000 })
  const hook = forceConflict(fs, 2)
  const r = await Promise.all([trySurface(a, 'prompt'), trySurface(b, 'prompt')])
  expect(hook.calls).toBeGreaterThan(2)
  expect(r.filter((x) => x !== null).length).toBe(1)
  const s = await a.storage.loadState(cfg)
  expect(s.pending).toEqual(r.find((x) => x !== null))
  expect((await events(a)).filter((e) => e.action === 'shown').length).toBe(1)
})

test('skip surfaces a different group', async () => {
  const { a } = setup()
  const first = plan.exercises[0]!
  await seed(a, { day: today, pending: pendingOf(first.id, first.group), lastResolvedAt: NOW - 60 * 60_000 })
  expect(await skip(a, first.id)).toBe(true)
  const s = await a.storage.loadState(cfg)
  expect(s.resolvedToday).toBe(1)
  expect(s.pending).not.toBe(null)
  expect(s.pending!.group).not.toBe(first.group)
  const ev = await events(a)
  expect(ev.map((e) => e.action)).toEqual(['skip', 'shown'])
})

test('skip does not surface a replacement when pacing says wait', async () => {
  const { a } = setup()
  const first = plan.exercises[0]!
  await seed(a, { day: today, pending: pendingOf(first.id, first.group), lastResolvedAt: NOW - 60_000 })
  await skip(a, first.id)
  const s = await a.storage.loadState(cfg)
  expect(s.pending).toBe(null)
  expect(s.lastResolvedAt).toBe(NOW)
})

test('snooze keeps the same exercise and hides it for 10 min', async () => {
  const { a } = setup()
  await seed(a, { day: today, pending: pendingOf('x') })
  expect(await snooze(a, 'x')).toBe(true)
  let s = await a.storage.loadState(cfg)
  expect(s.pending!.exerciseId).toBe('x')
  expect(s.pending!.snoozedUntil).toBe(NOW + 10 * 60_000)
  expect((await events(a)).map((e) => e.action)).toEqual(['snooze'])
  // expired snooze is actionable again
  const c2: Ctx = { ...a, now: NOW + 11 * 60_000 }
  expect(await done(c2, 'x')).toBe(true)
  s = await a.storage.loadState(cfg)
  expect(s.resolvedToday).toBe(1)
})

test('cap reached -> onPrompt surfaces nothing', async () => {
  const { a } = setup()
  await seed(a, { day: today, resolvedToday: plan.dailySets, lastResolvedAt: NOW - 3_600_000 })
  const r = await onPrompt(a)
  expect(r.surfaced).toBe(null)
})

test('onPrompt surfaces when due, increments promptsSinceLast', async () => {
  const { a } = setup()
  await seed(a, { day: today, lastResolvedAt: NOW - 3_600_000 })
  const r = await onPrompt(a)
  expect(r.surfaced).not.toBe(null)
  expect(r.surfaced!.amount).toBeGreaterThanOrEqual(1)
  expect((await a.storage.loadState(cfg)).promptsSinceLast).toBe(1)
})

test('pending amount is clamped to unit bounds', async () => {
  const ex = { ...plan.exercises[0]!, unit: 'reps' as const }
  const p2 = { ...plan, exercises: [ex], groupWeights: { [ex.group]: 1 } }
  const { a } = setup()
  const c: Ctx = { ...a, plan: p2 }
  await seed(c, { day: today, lastResolvedAt: NOW - 3_600_000, progress: { [ex.id]: 400 } })
  const r = await trySurface(c, 'prompt')
  expect(r!.amount).toBe(50)
})

test('rollover clears pending and offers summary once', async () => {
  const yesterday = new Date(2026, 11, 7, 23, 0).getTime()
  const now = new Date(2026, 11, 8, 9, 0).getTime()
  const { fs, a, b } = setup(now)
  const yday = dayKey(yesterday, cfg.dayStartsAtHour)
  await seed(a, { day: yday, pending: { ...pendingOf('x'), shownAt: yesterday }, resolvedToday: 3, progress: { x: 12 }, lastDoneAt: { x: 5 } })
  const hook = forceConflict(fs, 2)
  const r = await Promise.all([onPrompt(a), onPrompt(b)])
  expect(hook.calls).toBeGreaterThan(2)
  expect(r.filter((x) => x.offerSummaryFor === yday).length).toBe(1)
  expect(r.filter((x) => x.offerSummaryFor !== null).length).toBe(1)
  const s = await a.storage.loadState(cfg)
  expect(s.day).toBe(dayKey(now, cfg.dayStartsAtHour))
  expect(s.pending?.shownAt === yesterday).toBe(false)
  expect(s.resolvedToday).toBe(0)
  expect(s.progress).toEqual({ x: 12 })
  expect(s.lastDoneAt).toEqual({ x: 5 })
  expect(s.summaryOfferedFor).toBe(yday)
  expect(s.summaryDueFor).toBe(null)
})

test('rollover offers the last active day after several days', async () => {
  const now = new Date(2026, 11, 8, 9, 0).getTime()
  const { a } = setup(now)
  await seed(a, { day: '2026-12-04', usageLoggedDay: '2026-12-04' })
  expect((await onPrompt(a)).offerSummaryFor).toBe('2026-12-04')
})

test('rollState applies progression only when due', () => {
  const ex = plan.exercises[0]!
  const evs = [1, 2].flatMap((i) => (['shown', 'done'] as const).map((action) => ({ t: i, day: '2026-12-05', action, exerciseId: ex.id, group: ex.group })))
  const prev: State = { ...emptyState('2026-12-07'), lastProgressionDay: null, usageLoggedDay: '2026-12-07' }
  const on = rollState(prev, '2026-12-08', { config: { ...cfg, progression: true }, plan, events: evs, fetched: true })
  expect(on.state.progress[ex.id]).toBeGreaterThan(ex.base[plan.level])
  expect(on.state.lastProgressionDay).toBe('2026-12-08')
  expect(on.state.summaryDueFor).toBe('2026-12-07')
  expect(on.state.summaryOfferedFor).toBe(null)
  const recent = rollState({ ...prev, lastProgressionDay: '2026-12-04' }, '2026-12-08', { config: { ...cfg, progression: true }, plan, events: evs, fetched: true })
  expect(recent.state.progress).toEqual({})
  expect(recent.state.lastProgressionDay).toBe('2026-12-04')
  const unfetched = rollState({ ...prev }, '2026-12-08', { config: { ...cfg, progression: true }, plan, events: [], fetched: false })
  expect(unfetched.state.progress).toEqual({})
  expect(unfetched.state.lastProgressionDay).toBe(null)
  const off = rollState(prev, '2026-12-08', { config: { ...cfg, progression: null }, plan, events: evs, fetched: true })
  expect(off.state.progress).toEqual({})
})

test('usage logged once per day', async () => {
  const { a, b } = setup()
  await Promise.all([onPrompt(a), onPrompt(b)])
  await onPrompt(a)
  expect((await events(a)).filter((e) => e.action === 'usage').length).toBe(1)
})

test('drinkWater increments and logs', async () => {
  const { a, b } = setup()
  await Promise.all([drinkWater(a), drinkWater(b)])
  const s = await a.storage.loadState(cfg)
  expect(s.water.count).toBe(2)
  expect(s.water.lastAt).toBe(NOW)
  expect((await events(a)).filter((e) => e.action === 'water').length).toBe(2)
})

test('pause blocks surfacing until resume', async () => {
  const { a } = setup()
  await seed(a, { day: today, lastResolvedAt: NOW - 3_600_000 })
  expect(await pause(a)).toBe(true)
  expect((await events(a)).filter((e) => e.action === 'pause').length).toBe(1)
  expect((await onPrompt(a)).surfaced).toBe(null)
  expect(await resume(a)).toBe(true)
  expect((await a.storage.loadState(cfg)).pausedDay).toBe(null)
  expect((await onPrompt(a)).surfaced).not.toBe(null)
})

test('next-day drinkWater then onPrompt still offers the summary exactly once across two tabs', async () => {
  const now = new Date(2026, 11, 8, 9, 0).getTime()
  const { fs, a, b } = setup(now)
  await seed(a, { day: '2026-12-07', resolvedToday: 1 })
  expect(await drinkWater(a)).toBe(true)
  expect((await a.storage.loadState(cfg)).summaryDueFor).toBe('2026-12-07')
  const hook = forceConflict(fs, 2)
  const r = await Promise.all([onPrompt(a), onPrompt(b)])
  expect(hook.calls).toBeGreaterThan(2)
  expect(r.filter((x) => x.offerSummaryFor === '2026-12-07').length).toBe(1)
  expect(r.filter((x) => x.offerSummaryFor !== null).length).toBe(1)
  expect((await onPrompt(a)).offerSummaryFor).toBe(null)
})

test('history read failure on rollover does not consume the progression window', async () => {
  const now = new Date(2026, 11, 8, 9, 0).getTime()
  const { a } = setup(now)
  await seed(a, { day: '2026-12-07' })
  const failing: Ctx = {
    ...a, config: { ...cfg, progression: true },
    storage: { ...a.storage, readHistory: async () => { throw new Error('read failed') } },
  }
  await onPrompt(failing)
  const s = await a.storage.loadState(cfg)
  expect(s.day).toBe('2026-12-08')
  expect(s.lastProgressionDay).toBe(null)
  expect(s.progress).toEqual({})
})

test('old state files without summaryDueFor parse as null', async () => {
  const { fs, a } = setup()
  const { summaryDueFor: _drop, ...old } = { ...emptyState(today) }
  fs.files.set('/home/u/.claude-workout/state.json', JSON.stringify(old))
  expect((await a.storage.loadState(cfg)).summaryDueFor).toBe(null)
})

test('rollState: an idle day does not overwrite the summary still due for an active day', () => {
  const opts = { config: cfg, plan, events: [], fetched: true }
  const idle: State = { ...emptyState('2026-12-07'), summaryDueFor: '2026-12-05' }
  expect(rollState(idle, '2026-12-08', opts).state.summaryDueFor).toBe('2026-12-05')
  expect(rollState({ ...idle, summaryDueFor: null }, '2026-12-08', opts).state.summaryDueFor).toBe(null)
  // any activity on the day rolled away makes it the summary day
  for (const active of [
    { usageLoggedDay: '2026-12-07' }, { resolvedToday: 1 }, { water: { count: 1, lastAt: 1, remindedAt: null } },
  ] as Partial<State>[]) {
    expect(rollState({ ...idle, ...active }, '2026-12-08', opts).state.summaryDueFor).toBe('2026-12-07')
  }
})

test('rollState records what progression changed, for the summary of the day rolled away', () => {
  const ex = plan.exercises[0]!
  const evs = [1, 2].flatMap((i) => (['shown', 'done'] as const).map((action) => ({ t: i, day: '2026-12-05', action, exerciseId: ex.id, group: ex.group })))
  const prev: State = { ...emptyState('2026-12-07'), usageLoggedDay: '2026-12-07', progress: { [ex.id]: 12 } }
  const on = rollState(prev, '2026-12-08', { config: { ...cfg, progression: true }, plan, events: evs, fetched: true })
  expect(on.state.lastProgression).toEqual([{ id: ex.id, from: 12, to: 13, day: '2026-12-07' }])
  // an idle day rolled away: changes are filed under the summary day that is still due
  const idle = rollState({ ...prev, usageLoggedDay: null, summaryDueFor: '2026-12-04' }, '2026-12-08',
    { config: { ...cfg, progression: true }, plan, events: evs, fetched: true })
  expect(idle.state.lastProgression.map((x) => x.day)).toEqual(['2026-12-04'])
  // no progression at this rollover: the previous record is kept
  const kept = rollState({ ...on.state, day: '2026-12-08', usageLoggedDay: '2026-12-08' }, '2026-12-09',
    { config: { ...cfg, progression: true }, plan, events: evs, fetched: true })
  expect(kept.state.lastProgression).toEqual(on.state.lastProgression)
})

test('a config.level change resets progress in the same write; same level keeps it', async () => {
  const { a } = setup()
  await seed(a, { day: today, progress: { x: 12 }, progressLevel: 'beginner' })
  await drinkWater(a)
  expect((await a.storage.loadState(cfg)).progress).toEqual({ x: 12 })
  const adv: Ctx = { ...a, config: { ...cfg, level: 'advanced' } }
  await drinkWater(adv)
  const s = await a.storage.loadState(cfg)
  expect(s.progress).toEqual({})
  expect(s.progressLevel).toBe('advanced')
  expect(s.water.count).toBe(2)
  // a no-op step still writes the reset
  await seed(a, { day: today, progress: { x: 12 }, progressLevel: 'beginner' })
  await done(adv, 'nothing-pending')
  expect((await a.storage.loadState(cfg)).progress).toEqual({})
})

test('state from before progressLevel existed adopts config.level without losing progress', async () => {
  const { a } = setup()
  await seed(a, { day: today, progress: { x: 12 }, progressLevel: null })
  await drinkWater(a)
  const s = await a.storage.loadState(cfg)
  expect(s.progress).toEqual({ x: 12 })
  expect(s.progressLevel).toBe(cfg.level)
})

test('a history list failure (not ENOENT) on rollover does not consume the progression window', async () => {
  const now = new Date(2026, 11, 8, 9, 0).getTime()
  const { fs, a } = setup(now)
  await seed(a, { day: '2026-12-07', usageLoggedDay: '2026-12-07' })
  fs.list = () => Promise.reject(Object.assign(new Error('list failed: EIO'), { code: 'EIO' }))
  await onPrompt({ ...a, config: { ...cfg, progression: true } })
  const s = await a.storage.loadState(cfg)
  expect(s.day).toBe('2026-12-08')
  expect(s.lastProgressionDay).toBe(null)
})
