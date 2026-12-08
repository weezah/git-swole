import { expect, mock, test } from 'claude-code/testing'
import { memoryFs } from '../src/io/fs-like'
import type { MemoryFs } from '../src/io/fs-like'
import { createStorage } from '../src/io/storage'
import { defaultConfig, emptyState } from '../src/core/validate'
import { premadePlan } from '../src/core/plans'
import { dayKey } from '../src/core/day'
import { markWaterReminded } from '../src/app/actions'
import { summaryMarkdown, weekStrip } from '../src/ui/text'
import type { Config, HistoryEvent, State } from '../src/core/types'

const HOME = '/home/u'
const NOW = new Date(2026, 11, 8, 12, 0).getTime()
const MIN = 60_000
const TODAY = dayKey(NOW, 4)
const YESTERDAY = dayKey(NOW - 86_400_000, 4)
const cfg0 = defaultConfig()
const plan = premadePlan(cfg0.goal, cfg0.level, cfg0.limits)

const PANE = {
  plugin: 'git-swole', component: 'Pane', requestId: 'workout', surface: 'terminal',
  props: { title: 'git-swole', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

const broken = { read: false }
const slow: { ms: number; sleep: ((ms: number) => Promise<void>) | null } = { ms: 0, sleep: null }
function bindFs(on: any, fs: MemoryFs) {
  const answer = (fn: (e: any) => Promise<unknown>, op?: 'read') => async (_: unknown, e: any) => {
    try {
      if (op !== undefined && broken[op]) throw new Error('EIO disk on fire')
      if (op === 'read' && slow.ms > 0 && slow.sleep !== null) await slow.sleep(slow.ms)
      return { value: await fn(e) }
    } catch (err) { return { deny: (err as Error).message } }
  }
  on('fs.read', answer((e) => fs.read(e.path), 'read'))
  on('fs.exists', answer((e) => fs.exists(e.path)))
  on('fs.list', answer((e) => fs.list(e.path)))
  on('fs.stat', answer((e) => fs.stat(e.path)))
  on('fs.write', answer((e) =>
    e.ifVersion === undefined ? fs.write(e.path, e.text) : fs.write(e.path, e.text, { ifVersion: e.ifVersion })))
}

async function setup(
  $: any, on: any,
  o: { patch?: (s: State) => Partial<State>; config?: Partial<Config>; placed?: boolean; history?: HistoryEvent[] } = {},
) {
  broken.read = false
  slow.ms = 0
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME })
  on('command.register', () => ({ value: { command: 'swole' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))
  const toasts: { text: string; key?: string; isRemoval?: true }[] = []
  on('ui.toast', (_: unknown, e: any) => { toasts.push({ text: e.text, key: e.key, ...(e.isRemoval ? { isRemoval: true as const } : {}) }); return { value: undefined } })
  const placed = o.placed ?? true
  on('ui.panes', () => ({ value: [{ id: 'workout', title: 'git-swole', isShown: placed, isFocused: false, isPlaced: placed }] }))
  const cfg = { ...cfg0, ...o.config }
  const fs = memoryFs()
  fs.files.set(`${HOME}/.claude-workout/config.json`, JSON.stringify(cfg))
  const storage = createStorage(fs, HOME, { now: () => NOW })
  // quiet by default: nothing due on the first prompt
  const base = { ...emptyState(TODAY), lastResolvedAt: NOW - 1000, water: { count: 0, lastAt: NOW - 1000, remindedAt: null } }
  await storage.mutateState(cfg, () => ({ state: { ...base, ...o.patch?.(base) }, result: null }))
  if (o.history) await storage.appendHistory(o.history)
  bindFs(on, fs)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  slow.sleep = (ms) => clock.sleep(ms)
  return { storage, clock, fs, toasts, cfg }
}
const submit = async ($: any, clock: any, text = 'hello there') => {
  const r = await $.prompt.submit({ text })
  await clock.settle()
  return r
}
const DUE = { lastResolvedAt: NOW - 45 * MIN }

test('prompt passes through unchanged even when storage throws', async ($, on) => {
  const { clock, toasts } = await setup($, on, { patch: () => DUE })
  broken.read = true
  const r: any = await submit($, clock, 'keep me exactly')
  expect(JSON.stringify(r)).toContain('keep me exactly')
  expect(toasts.length).toBe(0)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /couldn't read/ })).toBeTruthy()
})

test('hidden pane -> one toast with the exercise', async ($, on) => {
  const { clock, toasts } = await setup($, on, { patch: () => DUE, placed: false })
  await submit($, clock)
  const t = toasts.filter((x) => x.key === 'workout-set')
  expect(t.length).toBe(1)
  expect(t[0]!.text).toMatch(/^\d+ /)
  expect(t[0]!.text).toContain('open the git-swole pane (ctrl+x tab) or /swole done')
})

test('visible pane -> no set toast', async ($, on) => {
  const { clock, toasts } = await setup($, on, { patch: () => DUE, placed: true })
  await submit($, clock)
  expect(toasts.filter((x) => x.key === 'workout-set').length).toBe(0)
})

test('water toast fires once across two tabs', async () => {
  const fs = memoryFs()
  const cfg = cfg0
  const a = createStorage(fs, HOME, { now: () => NOW })
  const b = createStorage(fs, HOME, { now: () => NOW })
  const base = { ...emptyState(TODAY), water: { count: 0, lastAt: NOW - 61 * MIN, remindedAt: null } }
  await a.mutateState(cfg, () => ({ state: base, result: null }))
  const ctx = (storage: typeof a) => ({ storage, config: cfg, configTrusted: true, plan, now: NOW })
  const results = await Promise.all([markWaterReminded(ctx(a)), markWaterReminded(ctx(b))])
  expect(results.filter(Boolean).length).toBe(1)
  expect((await a.loadState(cfg)).water.remindedAt).toBe(NOW)
  expect(await markWaterReminded(ctx(b))).toBe(false)
})

test('water due on a prompt toasts once, then not again', async ($, on) => {
  const { clock, toasts } = await setup($, on, {
    patch: (s) => ({ water: { ...s.water, lastAt: NOW - 61 * MIN } }),
  })
  await submit($, clock)
  await submit($, clock)
  expect(toasts.filter((x) => x.key === 'workout-water').map((x) => x.text)).toEqual(['💧 Hydrate or diedrate, bro'])
})

test('new day shows the summary view once', async ($, on) => {
  const ev = (action: HistoryEvent['action'], extra: Partial<HistoryEvent> = {}): HistoryEvent =>
    ({ t: NOW - 86_400_000, day: YESTERDAY, action, ...extra })
  const ex = plan.exercises[0]!
  const { clock, storage, cfg } = await setup($, on, {
    patch: () => ({ day: YESTERDAY, summaryDueFor: null, usageLoggedDay: YESTERDAY }),
    history: [
      ev('done', { exerciseId: ex.id, group: ex.group, amount: 10, unit: 'reps' }),
      ev('done', { exerciseId: ex.id, group: ex.group, amount: 10, unit: 'reps' }),
      ev('water'), ev('skip'),
    ],
  })
  // session.start's refresh rolled the day and left summaryDueFor set
  expect((await storage.loadState(cfg)).summaryDueFor).toBe(YESTERDAY)
  await submit($, clock)
  let ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Markdown', text: new RegExp(`.*${YESTERDAY}`) })).toBeTruthy()
  expect(await ui.find({ type: 'Markdown', text: new RegExp(`${ex.name}: 20 \\(2 sets\\)`) })).toBeTruthy()
  await ui.press({ key: 'got-it' })
  await ui.unmount()
  await submit($, clock)
  ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Markdown', text: /gains report/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /Sets \d+ \/ \d+/ })).toBeTruthy()
})

test('long-task timer surfaces only if the turn is still running', async ($, on) => {
  const { clock, storage, cfg, toasts } = await setup($, on, {
    config: { pacing: { mode: 'long-task', seconds: 60 } }, placed: false,
  })
  // turn 1 completes before the timer fires
  await submit($, clock)
  await clock.advance(30_000)
  await $.turn.complete({ answer: 'ok', durationMs: 30_000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(60_000)
  expect((await storage.loadState(cfg)).pending).toBeNull()
  expect(toasts.filter((x) => x.key === 'workout-set').length).toBe(0)
  // turn 2 keeps running past the timer
  await submit($, clock)
  await clock.advance(61_000)
  expect((await storage.loadState(cfg)).pending).not.toBeNull()
  expect(toasts.filter((x) => x.key === 'workout-set').length).toBe(1)
})

test('time mode never starts the long-task timer', async ($, on) => {
  const { clock, storage, cfg } = await setup($, on, { config: { pacing: { mode: 'time', minutes: 4000 } } })
  await submit($, clock)
  await clock.advance(3_600_000)
  expect((await storage.loadState(cfg)).pending).toBeNull()
})

test('summaryMarkdown format', () => {
  const ex = plan.exercises.find((x) => x.unit === 'seconds') ?? plan.exercises[0]!
  const md = summaryMarkdown(
    { byExercise: [{ exerciseId: ex.id, amount: 60, unit: 'seconds', sets: 2 }, { exerciseId: 'gone', amount: 5, unit: 'reps', sets: 1 }],
      water: 3, done: 3, skipped: 1, snoozed: 2 },
    '2026-12-07', 4, [{ name: 'Push-ups', from: 10, to: 11 }], plan, 'Gains this week: T ✓  W ✗  T –  F ✓  S –  S –  M ✓',
  )
  expect(md).toContain('Gains this week: T ✓  W ✗  T –  F ✓  S –  S –  M ✓')
  expect(md).toContain('## Monday, 2026-12-07')
  expect(md).toContain(`${ex.name}: 60 s (2 sets)`)
  expect(md).toContain('gone: 5 (1 sets)')
  expect(md).toContain('💧 Hydration: 3')
  expect(md).toContain('Skipped 1 · snoozed 2')
  expect(md).toContain('4-day streak')
  expect(md).toContain('Next: Push-ups 10 → 11')
  expect(summaryMarkdown({ byExercise: [], water: 0, done: 0, skipped: 0, snoozed: 0 }, '2026-12-07', 0, [], plan, '')).not.toContain('Next:')
})

const LT = { pacing: { mode: 'long-task', seconds: 60 } } as const

test('a subagent turn.complete does not cancel the main turn timer', async ($, on) => {
  const { clock, storage, cfg } = await setup($, on, { config: LT, placed: false })
  await submit($, clock)
  await clock.advance(20_000)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 'sub', agentId: 'agent-1', reason: 'answer' })
  await clock.advance(41_000)
  expect((await storage.loadState(cfg)).pending).not.toBeNull()
})

test('slash commands are not prompts: no count, no timer', async ($, on) => {
  const { clock, storage, cfg } = await setup($, on, { config: LT })
  await $.prompt.submit({ text: '/swole', command: { name: 'swole', args: '' } } as any)
  await clock.advance(120_000)
  const s = await storage.loadState(cfg)
  expect(s.promptsSinceLast).toBe(0)
  expect(s.pending).toBeNull()
})

test('a prompt delivered into a running turn neither counts nor restarts the timer', async ($, on) => {
  const { clock, storage, cfg } = await setup($, on, { config: LT })
  await submit($, clock)
  await clock.advance(30_000)
  await $.prompt.submit({ text: 'more', turnId: 'running' } as any)
  await clock.settle()
  expect((await storage.loadState(cfg)).promptsSinceLast).toBe(1)
  await clock.advance(31_000) // 61 s after the first prompt: the original timer still fires
  expect((await storage.loadState(cfg)).pending).not.toBeNull()
})

test('a poll refresh that finishes after the summary was set keeps the summary view', async ($, on) => {
  const ex = plan.exercises[0]!
  const { clock, storage, cfg } = await setup($, on, {
    patch: () => ({ day: YESTERDAY, usageLoggedDay: YESTERDAY }),
    history: [{ t: NOW - 86_400_000, day: YESTERDAY, action: 'done', exerciseId: ex.id, group: ex.group, amount: 10, unit: 'reps' }],
  })
  await storage.mutateState(cfg, (s) => ({ state: { ...s }, result: null })) // bump the version
  slow.ms = 5000
  await clock.advance(3000) // poll starts a refresh that stalls on its first read
  slow.ms = 0
  await submit($, clock) // summary offered while that refresh is in flight
  await clock.advance(6000) // the stalled refresh completes
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Markdown', text: /gains report/ })).toBeTruthy()
})

test('weekStrip: 7 days oldest to newest with weekday initials and history marks', () => {
  const done = (day: string): HistoryEvent => ({ t: 0, day, action: 'done', exerciseId: 'x', group: 'push', amount: 1, unit: 'reps' })
  const use = (day: string): HistoryEvent => ({ t: 0, day, action: 'usage' })
  // Mon 12-07 is the summary day; today is Tue 12-08. Target 2, threshold 50% -> 1 set counts.
  const events = [use('2026-12-01'), done('2026-12-01'), use('2026-12-02'), use('2026-12-07'), done('2026-12-07')]
  expect(weekStrip(events, '2026-12-07', '2026-12-08', 2, 0.5)).toBe('Gains this week: T ✓  W ✗  T –  F –  S –  S –  M ✓')
})

test('the daily summary shows the week strip and the progression change made at its rollover', async ($, on) => {
  const ex = plan.exercises[0]!
  const at = (day: string, action: HistoryEvent['action']): HistoryEvent =>
    ({ t: NOW - 86_400_000, day, action, exerciseId: ex.id, group: ex.group, amount: 10, unit: ex.unit })
  const twoDaysAgo = dayKey(NOW - 2 * 86_400_000, 4)
  const { clock, storage, cfg } = await setup($, on, {
    config: { progression: true },
    patch: () => ({ day: YESTERDAY, summaryDueFor: null, usageLoggedDay: YESTERDAY, progress: { [ex.id]: 10 } }),
    history: [at(twoDaysAgo, 'shown'), at(twoDaysAgo, 'done'), at(YESTERDAY, 'usage'), at(YESTERDAY, 'shown'), at(YESTERDAY, 'done')],
  })
  expect((await storage.loadState(cfg)).lastProgression).toEqual([{ id: ex.id, from: 10, to: 11, day: YESTERDAY }])
  await submit($, clock)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Markdown', text: /Gains this week: (\S [✓✗–]  ){6}\S [✓✗–]/ })).toBeTruthy()
  expect(await ui.find({ type: 'Markdown', text: new RegExp(`Next: ${ex.name} 10 → 11`) })).toBeTruthy()
})

test('the set toast is removed once the set is resolved (or replaced)', async ($, on) => {
  const { clock, toasts, storage, cfg } = await setup($, on, { patch: () => DUE, placed: false })
  await submit($, clock)
  expect(toasts.filter((x) => x.key === 'workout-set' && !x.isRemoval).length).toBe(1)
  expect(toasts.filter((x) => x.isRemoval).length).toBe(0)
  // resolved from another tab: the poll notices and removes it
  await storage.mutateState(cfg, (s) => ({ state: { ...s, pending: null }, result: null }))
  await clock.advance(3000)
  expect(toasts.filter((x) => x.key === 'workout-set' && x.isRemoval).length).toBe(1)
  await clock.advance(3000)
  expect(toasts.filter((x) => x.key === 'workout-set' && x.isRemoval).length).toBe(1) // once
})
