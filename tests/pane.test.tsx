import { expect, mock, test } from 'claude-code/testing'
import { memoryFs } from '../src/io/fs-like'
import type { MemoryFs } from '../src/io/fs-like'
import { createStorage } from '../src/io/storage'
import { defaultConfig, emptyState } from '../src/core/validate'
import { premadePlan } from '../src/core/plans'
import { nextText } from '../src/ui/pane'
import type { Snapshot } from '../src/app/session'
import { dayKey } from '../src/core/day'
import type { Pending, State } from '../src/core/types'

const HOME = '/home/u'
const NOW0 = new Date(2026, 11, 8, 12, 0).getTime()
const NOW = NOW0
const cfg = defaultConfig()
const plan = premadePlan(cfg.goal, cfg.level, cfg.limits)

const PANE = {
  plugin: 'git-swole',
  component: 'Pane',
  requestId: 'workout',
  props: {
    title: 'git-swole',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

// A hook that throws is "skipped" (the plugin sees "no implementation"); a missing file is
// answered as a refusal whose reason keeps the ENOENT text storage.ts looks for.
const broken = { read: false, stat: false }
function bindFs(on: any, fs: MemoryFs) {
  const answer = (fn: (e: any) => Promise<unknown>, op?: 'read' | 'stat') => async (_: unknown, e: any) => {
    try {
      if (op !== undefined && broken[op]) throw new Error(`EIO disk on fire (${op})`)
      return { value: await fn(e) }
    } catch (err) { return { deny: (err as Error).message } }
  }
  on('fs.read', answer((e) => fs.read(e.path), 'read'))
  on('fs.exists', answer((e) => fs.exists(e.path)))
  on('fs.list', answer((e) => fs.list(e.path)))
  on('fs.stat', answer((e) => fs.stat(e.path), 'stat'))
  on('fs.write', answer((e) =>
    e.ifVersion === undefined ? fs.write(e.path, e.text) : fs.write(e.path, e.text, { ifVersion: e.ifVersion })))
}

async function setup($: any, on: any, patch: (s: State, now: number) => Partial<State>, files: Record<string, string> = {}, NOW = NOW0) {
  broken.read = false
  broken.stat = false
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME })
  on('command.register', () => ({ value: { command: 'swole' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  const fs = memoryFs()
  fs.files.set(`${HOME}/.claude-workout/config.json`, JSON.stringify(cfg))
  for (const [k, v] of Object.entries(files)) fs.files.set(`${HOME}/.claude-workout/${k}`, v)
  const storage = createStorage(fs, HOME, { now: () => NOW })
  const base = emptyState(dayKey(NOW, cfg.dayStartsAtHour))
  await storage.mutateState(cfg, () => ({ state: { ...base, ...patch(base, NOW) }, result: null }))
  // The plugin runs in its own module instance: it reaches the disk only through `$.fs`,
  // which these hooks answer from the same memoryFs. Its session.start runs refresh().
  bindFs(on, fs)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  return { storage, clock }
}
const pend = (now: number, over: Partial<Pending> = {}): Pending => ({
  exerciseId: plan.exercises[0]!.id, group: plan.exercises[0]!.group, amount: 12, unit: 'reps',
  shownAt: now - 1000, snoozedUntil: null, ...over,
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`today view shows pending exercise and three action buttons (${surface})`, async ($, on) => {
    await setup($, on, (_, now) => ({ pending: pend(now) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /12 / })).toBeTruthy()
    for (const key of ['done', 'snooze', 'skip']) expect(await ui.find({ type: 'Button', key })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /d done · s snooze · k skip/ })).toBeTruthy()
    await ui.unmount()
  })

  test(`pressing done clears the card and bumps Sets (${surface})`, async ($, on) => {
    await setup($, on, (_, now) => ({ pending: pend(now) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /Sets 0 \/ 8/ })).toBeTruthy()
    await ui.press({ key: 'done' })
    expect(await ui.find({ type: 'Text', text: /Sets 1 \/ 8/ })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'done' })).toBeFalsy()
    await ui.unmount()
  })

  test(`snoozed shows "next in" (${surface})`, async ($, on) => {
    await setup($, on, (_, now) => ({ pending: pend(now, { snoozedUntil: now + 10 * 60_000 }) }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /Next set in 10 min/ })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'done' })).toBeFalsy()
    await ui.unmount()
  })

  test(`water + increments (${surface})`, async ($, on) => {
    await setup($, on, () => ({}))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /💧 0 \/ 8/ })).toBeTruthy()
    await ui.press({ key: 'water' })
    expect(await ui.find({ type: 'Text', text: /💧 1 \/ 8/ })).toBeTruthy()
    await ui.unmount()
  })
}

// An exercise-less plan cannot come off disk (validatePlan rejects it and storage falls back to
// the premade plan), so the hint is checked on the view's own text function.
test('no exercises shows the setup hint', () => {
  const snap: Snapshot = {
    state: emptyState('2026-12-08'), plan: { ...plan, exercises: [] }, config: cfg, streak: 0, notice: null, view: 'today', summaryDay: null,
  }
  expect(nextText(snap, NOW)).toBe('No exercises match your limits, bro — run /swole setup')
})

test('nextText: paused, goal reached, prompts and long-task modes', () => {
  const st = emptyState('2026-12-08')
  const mk = (state: State, config = cfg): Snapshot => ({ state, plan, config, streak: 0, notice: null, view: 'today', summaryDay: null })
  expect(nextText(mk({ ...st, pausedDay: st.day }), NOW)).toContain('Rest day')
  expect(nextText(mk({ ...st, resolvedToday: 8 }), NOW)).toContain('Daily gains: secured')
  expect(nextText(mk({ ...st, promptsSinceLast: 1 }, { ...cfg, pacing: { mode: 'prompts', everyN: 3 } }), NOW)).toContain('Next set after 2 more prompts')
  expect(nextText(mk(st, { ...cfg, pacing: { mode: 'long-task', seconds: 60 } }), NOW)).toContain('Next set drops during the next long task')
  expect(nextText(mk({ ...st, lastResolvedAt: NOW - 10 * 60_000 }), NOW)).toContain('Next set in 30 min')
})

test('a state.json version change redraws the same mounted pane (cross-tab poll)', async ($, on) => {
  const { storage, clock } = await setup($, on, () => ({}))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Sets 0 \/ 8/ })).toBeTruthy()
  await storage.mutateState(cfg, (s) => ({ state: { ...s, resolvedToday: 3 }, result: null }))
  await clock.advance(3000)
  // same mount, no remount: the atom write must have repainted it
  expect(await ui.find({ type: 'Text', text: /Sets 3 \/ 8/ })).toBeTruthy()
  await ui.unmount()
})

test('a storage error during a press shows a notice and does not throw', async ($, on) => {
  await setup($, on, (_, now) => ({ pending: pend(now) }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  broken.read = true
  await ui.press({ key: 'done' })
  expect(await ui.find({ type: 'Text', text: /git-swole dropped the bar: couldn't read ~\/\.claude-workout \(.*EIO/ })).toBeTruthy()
  broken.read = false
  await ui.unmount()
})

test('the poll survives a throwing stateVersion and refreshes on the next tick', async ($, on) => {
  const { storage, clock } = await setup($, on, () => ({}))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  broken.stat = true
  await clock.advance(3000)
  expect(await ui.find({ type: 'Text', text: /couldn't read .*EIO/ })).toBeTruthy()
  broken.stat = false
  await storage.mutateState(cfg, (s) => ({ state: { ...s, resolvedToday: 2 }, result: null }))
  await clock.advance(3000)
  expect(await ui.find({ type: 'Text', text: /Sets 2 \/ 8/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /couldn't read/ })).toBeFalsy()
  await ui.unmount()
})

test('an expired snooze reappears on the mounted pane with no state.json write', async ($, on) => {
  const { clock } = await setup($, on, (_, now) => ({ pending: pend(now, { snoozedUntil: now + 5 * 60_000 }) }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Next set in 5 min/ })).toBeTruthy()
  await clock.advance(2 * 60_000)
  expect(await ui.find({ type: 'Text', text: /Next set in 3 min/ })).toBeTruthy()
  await clock.advance(4 * 60_000)
  expect(await ui.find({ type: 'Button', key: 'done' })).toBeTruthy()
  await ui.unmount()
})

test('an idle pane rolls to the new day after the day start (04:00)', async ($, on) => {
  const start = new Date(2026, 11, 9, 3, 58).getTime() // still workout day 12-08
  const { clock, storage } = await setup($, on, () => ({ resolvedToday: 3 }), {}, start)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Sets 3 \/ 8/ })).toBeTruthy()
  await clock.advance(3 * 60_000)
  expect(await ui.find({ type: 'Text', text: /Sets 0 \/ 8/ })).toBeTruthy()
  expect((await storage.loadState(cfg)).day).toBe('2026-12-09')
  await ui.unmount()
})
