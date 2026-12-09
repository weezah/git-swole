import { expect, mock, test } from 'claude-code/testing'
import { memoryFs } from '../src/io/fs-like'
import type { MemoryFs } from '../src/io/fs-like'
import { createStorage } from '../src/io/storage'
import { defaultConfig, emptyState } from '../src/core/validate'
import { premadePlan } from '../src/core/plans'
import { dayKey } from '../src/core/day'
import { historyMarkdown } from '../src/ui/text'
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

const registered: any[] = []
const opened = { count: 0 }
const broken: { read: boolean; path: RegExp | null } = { read: false, path: null }
const slow: { ms: number; sleep: ((ms: number) => Promise<void>) | null } = { ms: 0, sleep: null }
function bindFs(on: any, fs: MemoryFs) {
  const answer = (fn: (e: any) => Promise<unknown>, op?: 'read') => async (_: unknown, e: any) => {
    try {
      if (op !== undefined && (broken[op] || broken.path?.test(e.path))) throw new Error('EIO disk on fire')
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
  broken.path = null
  registered.length = 0
  opened.count = 0
  slow.ms = 0
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME })
  on('command.register', (_: unknown, e: any) => { registered.push(e); return { value: { command: 'swole' } } })
  on('ui.open', () => { opened.count++; return { value: { isPlaced: true } } })
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))
  const toasts: { text: string; key?: string }[] = []
  on('ui.toast', (_: unknown, e: any) => { toasts.push({ text: e.text, key: e.key }); return { value: undefined } })
  const placed = o.placed ?? true
  on('ui.panes', () => ({ value: [{ id: 'workout', title: 'git-swole', isShown: placed, isFocused: false, isPlaced: placed }] }))
  const cfg = { ...cfg0, ...o.config }
  const fs = memoryFs()
  fs.files.set(`${HOME}/.git-swole/config.json`, JSON.stringify(cfg))
  const storage = createStorage(fs, HOME, { now: () => NOW })
  // quiet by default: nothing due on the first prompt
  const base = { ...emptyState(TODAY), lastResolvedAt: NOW - 1000, water: { count: 0, lastAt: NOW - 1000, remindedAt: null } }
  await storage.mutateState(cfg, () => ({ state: { ...base, ...o.patch?.(base) }, result: null }))
  if (o.history) await storage.appendHistory(o.history)
  bindFs(on, fs)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  slow.sleep = (ms) => clock.sleep(ms)
  return { storage, clock, fs, toasts, cfg, registered, opened }
}
const submit = async ($: any, clock: any, text = 'hello there') => {
  const r = await $.prompt.submit({ text })
  await clock.settle()
  return r
}

const DUE = { lastResolvedAt: NOW - 45 * MIN }
const SNOOZED = { snoozedUntil: NOW + 5 * MIN }
const pending = (extra: object = {}) => ({
  pending: { exerciseId: 'pushup', group: 'push' as const, amount: 12, unit: 'reps' as const, shownAt: NOW - MIN, snoozedUntil: null, ...extra },
})
const run = async ($: any, clock: any, args: string): Promise<string> => {
  const r: any = await $.command.run({ command: 'swole', args })
  await clock.settle()
  return typeof r === 'string' ? r : (r?.text ?? JSON.stringify(r))
}
const ev = (action: HistoryEvent['action'], day: string, extra: Partial<HistoryEvent> = {}): HistoryEvent =>
  ({ t: NOW, day, action, ...extra })
const doneEv = (day: string): HistoryEvent => ev('done', day, { exerciseId: 'pushup', group: 'push', amount: 12, unit: 'reps' })
const dayAgo = (n: number) => dayKey(NOW - n * 86_400_000, 4)

test('registers the single swole command', async ($, on) => {
  const { registered } = await setup($, on)
  expect(registered.length).toBe(1)
  expect(registered[0].name).toBe('swole')
  expect(registered[0].argumentHint).toBe('[today|history|water|pause|resume|setup|config|done|skip|snooze|next|show]')
  expect(registered[0].description).toContain('Swole breaks')
})

test('today (and empty args) shows the summary', async ($, on) => {
  const { clock } = await setup($, on, { history: [doneEv(TODAY), ev('water', TODAY)] })
  for (const args of ['', '  TODAY ']) {
    const t = await run($, clock, args)
    expect(t).toContain('Push-ups')
    expect(t).toContain('💧 Hydration: 1')
    expect(t).toContain('streak')
  }
})

test('history: one line per day, newest first, with marks', async ($, on) => {
  // default target 8 sets, threshold 50% -> need 4
  const four = [1, 2, 3, 4].map(() => doneEv(dayAgo(1)))
  const { clock } = await setup($, on, {
    history: [
      ev('usage', dayAgo(1)), ...four, ev('water', dayAgo(1)),
      ev('usage', dayAgo(2)), doneEv(dayAgo(2)),
      ev('usage', dayAgo(4)), ev('pause', dayAgo(4)),
    ],
  })
  const lines = (await run($, clock, 'history')).split('\n')
  expect(lines.length).toBe(7)
  expect(lines[0]).toBe(`${TODAY} 0/8 💧0 –`)
  expect(lines[1]).toBe(`${dayAgo(1)} 4/8 💧1 ✓`)
  expect(lines[2]).toBe(`${dayAgo(2)} 1/8 💧0 ✗`)
  expect(lines[3]).toBe(`${dayAgo(3)} 0/8 💧0 –`)
  expect(lines[4]).toBe(`${dayAgo(4)} 0/8 💧0 –`)
})

test('history N: default 7, clamped to 1-90, junk falls back to 7', async ($, on) => {
  const { clock } = await setup($, on)
  expect((await run($, clock, 'history 30')).split('\n').length).toBe(30)
  expect((await run($, clock, 'history 0')).split('\n').length).toBe(1)
  expect((await run($, clock, 'history 500')).split('\n').length).toBe(90)
  expect((await run($, clock, 'history abc')).split('\n').length).toBe(7)
})

test('historyMarkdown matches streak rules', () => {
  const events = [ev('usage', '2026-12-07'), doneEv('2026-12-07'), ev('usage', '2026-12-06')]
  const md = historyMarkdown(events, '2026-12-08', 3, 2, 0.5)
  expect(md.split('\n')).toEqual(['2026-12-08 0/2 💧0 –', '2026-12-07 1/2 💧0 ✓', '2026-12-06 0/2 💧0 ✗'])
})

test('pause then a due prompt surfaces nothing; resume brings it back', async ($, on) => {
  const { clock, toasts, storage, cfg } = await setup($, on, { patch: () => DUE, placed: false })
  expect(await run($, clock, 'pause')).toContain('Paused for the rest of today')
  await submit($, clock)
  expect(toasts.filter((x) => x.key === 'workout-set').length).toBe(0)
  expect((await storage.loadState(cfg)).pending).toBe(null)
  expect(await run($, clock, 'resume')).toContain('Resumed')
  await submit($, clock)
  expect(toasts.filter((x) => x.key === 'workout-set').length).toBe(1)
})

test('done with nothing pending, and with a snoozed set', async ($, on) => {
  const a = await setup($, on)
  expect(await run($, a.clock, 'done')).toContain('Nothing pending')
  expect(await run($, a.clock, 'skip')).toContain('Nothing pending')
  expect(await run($, a.clock, 'snooze')).toContain('Nothing pending')
})

test('done / skip / snooze act on the pending set', async ($, on) => {
  const a = await setup($, on, { patch: () => pending() })
  expect(await run($, a.clock, 'snooze')).toContain('Snoozed Push-ups for 10 min')
  expect((await a.storage.loadState(a.cfg)).pending?.snoozedUntil).toBe(NOW + 10 * MIN)
  expect(await run($, a.clock, 'snooze')).toContain('Already snoozed')
  expect(await run($, a.clock, 'done')).toContain('✓ 12 Push-ups done') // a snoozed set can be done early
  expect(await run($, a.clock, 'skip')).toContain('Nothing pending')
})

test('skip works on a snoozed set', async ($, on) => {
  const a = await setup($, on, { patch: () => pending(SNOOZED) })
  expect(await run($, a.clock, 'skip')).toContain('Skipped Push-ups')
  expect((await a.storage.loadState(a.cfg)).pending).toBe(null)
})

test('done records the set and refreshes the pane', async ($, on) => {
  const a = await setup($, on, { patch: () => pending() })
  expect(await run($, a.clock, 'done')).toContain('✓ 12 Push-ups done')
  const s = await a.storage.loadState(a.cfg)
  expect(s.pending).toBe(null)
  expect(s.resolvedToday).toBe(1)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /1 \/ 8/ })).toBeTruthy()
})

test('next surfaces a set now, ignoring the timer and the daily cap', async ($, on) => {
  // not due (just resolved) and already at the cap
  const a = await setup($, on, { patch: () => ({ resolvedToday: 8 }) })
  const t = await run($, a.clock, 'next')
  expect(t).toContain('Insatiable.')
  const s = await a.storage.loadState(a.cfg)
  expect(s.pending).not.toBe(null)
  expect(t).toContain(String(s.pending!.amount))
  const events = await a.storage.readHistory(TODAY)
  expect(events.filter((e) => e.action === 'shown').length).toBe(1)
  expect(await run($, a.clock, 'done')).toContain('done. Light weight')
  expect((await a.storage.loadState(a.cfg)).resolvedToday).toBe(9)
})

test('next keeps a showing set and brings a snoozed one back', async ($, on) => {
  const a = await setup($, on, { patch: () => pending() })
  expect(await run($, a.clock, 'next')).toContain('12 Push-ups is still up')
  expect(await run($, a.clock, 'snooze')).toContain('Snoozed')
  expect(await run($, a.clock, 'next')).toContain('Rest over. 12 Push-ups')
  const s = await a.storage.loadState(a.cfg)
  expect(s.pending?.exerciseId).toBe('pushup')
  expect(s.pending?.snoozedUntil).toBe(null)
})

test('next ends a pause so the set shows in the pane', async ($, on) => {
  const a = await setup($, on)
  await run($, a.clock, 'pause')
  expect(await run($, a.clock, 'next')).toContain('Rest day cancelled. Insatiable.')
  const s = await a.storage.loadState(a.cfg)
  expect(s.pausedDay).toBe(null)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Button', key: 'done' })).toBeTruthy()
})

test('skip replies and records', async ($, on) => {
  const a = await setup($, on, { patch: () => pending() })
  expect(await run($, a.clock, 'skip')).toContain('Skipped Push-ups')
  const events = await a.storage.readHistory(TODAY)
  expect(events.some((e) => e.action === 'skip' && e.exerciseId === 'pushup')).toBe(true)
})

test('water counts and replies', async ($, on) => {
  const a = await setup($, on)
  expect(await run($, a.clock, 'water')).toContain('💧 1 / 8')
  expect(await run($, a.clock, 'water')).toContain('💧 2 / 8')
})

test('show opens the pane', async ($, on) => {
  const a = await setup($, on)
  const before = a.opened.count
  expect(await run($, a.clock, 'show')).toContain('Opening the git-swole pane')
  expect(a.opened.count).toBe(before + 1)
})

test('setup opens the pane in onboarding view', async ($, on) => {
  const a = await setup($, on)
  const before = a.opened.count
  expect(await run($, a.clock, 'setup')).toContain('Opening setup in the git-swole pane')
  expect(a.opened.count).toBeGreaterThan(before)
})

test('config shows path, json and the edit hint', async ($, on) => {
  const { clock, cfg } = await setup($, on)
  const t = await run($, clock, 'config')
  expect(t).toContain(`${HOME}/.git-swole/config.json`)
  expect(t).toContain('```json')
  expect(t).toContain(JSON.stringify(cfg, null, 2))
  expect(t).toContain('Edit the file — changes apply on your next prompt.')
  expect(t).toContain('goal, level or limits: a premade plan is rebuilt to match')
  expect(t).toContain('a level change resets progression')
  expect(t).toContain("a custom plan keeps its exercises and uses your level; if it doesn't fit your limits you'll see a notice (run /swole setup)")
})

test('unknown subcommand lists every subcommand', async ($, on) => {
  const { clock } = await setup($, on)
  const t = await run($, clock, 'dance')
  for (const w of ['today', 'history', 'water', 'pause', 'resume', 'setup', 'config', 'done', 'skip', 'snooze', 'next', 'show']) {
    expect(t).toContain(w)
  }
})

test('storage failure becomes a one-line reply, never a throw', async ($, on) => {
  const { clock } = await setup($, on, { history: [doneEv(TODAY)] })
  broken.read = true
  for (const args of ['today', 'history', 'done', 'water', 'pause']) {
    const t = await run($, clock, args)
    expect(t).toMatch(/^git-swole dropped the bar: couldn't read ~\/\.git-swole \(.*EIO disk on fire.*\)$/)
  }
})

test('config shows the path and config even when state.json is broken', async ($, on) => {
  const { clock, cfg } = await setup($, on, { config: { snoozeMinutes: 7 } })
  broken.path = /state\.json$/
  const t = await run($, clock, 'config')
  expect(t).toContain(`${HOME}/.git-swole/config.json`)
  expect(t).toContain(JSON.stringify(cfg, null, 2))
})

test('history works with a broken state.json, and a broken history file is an error, not an empty list', async ($, on) => {
  const { clock } = await setup($, on, { history: [ev('usage', dayAgo(1)), doneEv(dayAgo(1))] })
  broken.path = /state\.json$/
  expect((await run($, clock, 'history 3')).split('\n')[1]).toBe(`${dayAgo(1)} 1/8 💧0 ✗`)
  broken.path = /history-.*\.jsonl$/
  expect(await run($, clock, 'history')).toMatch(/^git-swole dropped the bar: couldn't read ~\/\.git-swole \(.*EIO disk on fire.*\)$/)
  expect(await run($, clock, 'today')).toMatch(/^git-swole dropped the bar: couldn't read ~\/\.git-swole \(.*EIO disk on fire.*\)$/)
})
