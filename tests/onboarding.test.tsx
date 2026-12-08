import { expect, mock, test } from 'claude-code/testing'
import { memoryFs } from '../src/io/fs-like'
import type { MemoryFs } from '../src/io/fs-like'
import { createStorage } from '../src/io/storage'
import { defaultConfig, emptyState } from '../src/core/validate'
import { LIBRARY } from '../src/core/library'
import { dayKey } from '../src/core/day'
import type { Config, Exercise, Plan, State } from '../src/core/types'

const HOME = '/home/u'
const DIR = `${HOME}/.claude-workout`
const NOW = new Date(2026, 11, 8, 12, 0).getTime()
const TODAY = dayKey(NOW, 4)
const USAGE = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }

const PANE = {
  plugin: 'git-swole', component: 'Pane', requestId: 'workout', surface: 'terminal',
  props: { title: 'git-swole', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

function bindFs(on: any, fs: MemoryFs) {
  const answer = (fn: (e: any) => Promise<unknown>) => async (_: unknown, e: any) => {
    try { return { value: await fn(e) } } catch (err) { return { deny: (err as Error).message } }
  }
  on('fs.read', answer((e) => fs.read(e.path)))
  on('fs.exists', answer((e) => fs.exists(e.path)))
  on('fs.list', answer((e) => fs.list(e.path)))
  on('fs.stat', answer((e) => fs.stat(e.path)))
  on('fs.write', answer((e) =>
    e.ifVersion === undefined ? fs.write(e.path, e.text) : fs.write(e.path, e.text, { ifVersion: e.ifVersion })))
}

const pick = (id: string): Exercise => {
  const e = LIBRARY.find((x) => x.id === id)
  if (e === undefined) throw new Error(`no ${id}`)
  return { ...e, base: { ...e.base }, tags: [...e.tags] }
}
const customReply = () => JSON.stringify({
  version: 1, goal: 'general-fitness', level: 'beginner', source: 'custom',
  exercises: [pick('desk-pushup'), pick('squat'), pick('standing-crunch')],
  groupWeights: { push: 1, legs: 1, core: 1 }, dailySets: 6,
})

async function setup($: any, on: any, o: { config?: Config; plan?: Plan; state?: Partial<State>; reply?: () => unknown; gate?: Promise<void> } = {}) {
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME })
  const opened = { count: 0 }
  on('command.register', () => ({ value: { command: 'swole' } }))
  on('ui.open', () => { opened.count++; return { value: { isPlaced: true } } })
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  const prompts: string[] = []
  on('model.complete', async (_: unknown, e: any) => {
    prompts.push(e.prompt)
    if (o.gate !== undefined) await o.gate
    // the bottom of the chain answers with { value }, as the fs hooks do
    return { value: o.reply?.() ?? { isAnswered: true, text: customReply(), usage: USAGE } }
  })
  const fs = memoryFs()
  if (o.config !== undefined) {
    fs.files.set(`${DIR}/config.json`, JSON.stringify(o.config))
    const storage = createStorage(fs, HOME, { now: () => NOW })
    await storage.mutateState(o.config, () => ({ state: { ...emptyState(TODAY), ...o.state }, result: null }))
  }
  if (o.plan !== undefined) fs.files.set(`${DIR}/plan.json`, JSON.stringify(o.plan))
  bindFs(on, fs)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  return { fs, clock, opened, prompts }
}
const json = (fs: MemoryFs, name: string): any => {
  const t = fs.files.get(`${DIR}/${name}`)
  return t === undefined ? undefined : JSON.parse(t)
}

test('first run opens onboarding', async ($, on) => {
  const { opened } = await setup($, on)
  expect(opened.count).toBeGreaterThan(0)
  const ui = await $.ui.mount(PANE)
  for (const key of ['goal', 'level', 'pacing-mode', 'plan']) expect(await ui.find({ type: 'Select', key })).toBeTruthy()
  for (const key of ['notes', 'pacing-value']) expect(await ui.find({ type: 'Input', key })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'limit-no-floor' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'continue' })).toBeTruthy()
  await ui.unmount()
})

test('not first run: the pane opens on today', async ($, on) => {
  await setup($, on, { config: defaultConfig() })
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Select', key: 'goal' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /Sets 0 \/ 8/ })).toBeTruthy()
  await ui.unmount()
})

test('use premade saves config and plan and shows today', async ($, on) => {
  const { fs, prompts } = await setup($, on)
  const ui = await $.ui.mount(PANE)
  await ui.select({ key: 'goal', value: 'move-more' })
  await ui.select({ key: 'level', value: 'intermediate' })
  await ui.press({ key: 'limit-no-jumping' })
  await ui.select({ key: 'pacing-mode', value: 'prompts' })
  await ui.input({ key: 'pacing-value', text: '500', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /whole number from 1 to 100/ })).toBeTruthy()
  await ui.input({ key: 'pacing-value', text: '7', kind: 'change' })
  await ui.input({ key: 'notes', text: 'bad knees', kind: 'change' })
  await ui.press({ key: 'continue' })
  const cfg = json(fs, 'config.json')
  expect(cfg.goal).toBe('move-more')
  expect(cfg.level).toBe('intermediate')
  expect(cfg.limits).toEqual(['no-jumping'])
  expect(cfg.notes).toBe('bad knees')
  expect(cfg.pacing).toEqual({ mode: 'prompts', everyN: 7 })
  const plan = json(fs, 'plan.json')
  expect(plan.source).toBe('premade')
  expect(plan.goal).toBe('move-more')
  expect(plan.level).toBe('intermediate')
  expect(prompts).toHaveLength(0) // no model call for the premade path
  expect(await ui.find({ type: 'Text', text: /Today/ })).toBeTruthy()
  expect(await ui.find({ type: 'Select', key: 'goal' })).toBeFalsy()
  await ui.unmount()
})

async function toReview($: any, on: any) {
  const ctx = await setup($, on)
  const ui = await $.ui.mount(PANE)
  await ui.select({ key: 'plan', value: 'custom' })
  await ui.press({ key: 'continue' })
  await ctx.clock.settle()
  return { ...ctx, ui }
}

test('review: + raises amount, accept saves', async ($, on) => {
  const { ui, fs, prompts } = await toReview($, on)
  expect(prompts).toHaveLength(1)
  expect(await ui.find({ type: 'Text', text: 'Desk push-ups — 8' })).toBeTruthy()
  for (const key of ['minus-desk-pushup', 'plus-desk-pushup', 'remove-desk-pushup', 'accept', 'regenerate', 'premade']) {
    expect(await ui.find({ type: 'Button', key })).toBeTruthy()
  }
  expect(await ui.find({ type: 'Input', key: 'notes' })).toBeTruthy()
  await ui.press({ key: 'plus-desk-pushup' })
  expect(await ui.find({ type: 'Text', text: 'Desk push-ups — 9' })).toBeTruthy()
  await ui.press({ key: 'plus-desk-pushup' })
  await ui.press({ key: 'minus-desk-pushup' })
  expect(fs.files.has(`${DIR}/plan.json`)).toBe(false)
  await ui.press({ key: 'accept' })
  const plan = json(fs, 'plan.json')
  expect(plan.source).toBe('custom')
  expect(plan.goal).toBe('general-fitness')
  expect(plan.exercises.find((x: any) => x.id === 'desk-pushup').base.beginner).toBe(9)
  expect(json(fs, 'config.json')).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Today/ })).toBeTruthy()
  await ui.unmount()
})

test('review: minus clamps reps at 1', async ($, on) => {
  const { ui } = await toReview($, on)
  for (let i = 0; i < 10; i++) await ui.press({ key: 'minus-desk-pushup' })
  expect(await ui.find({ type: 'Text', text: 'Desk push-ups — 1' })).toBeTruthy()
  await ui.unmount()
})

test('review: accept with an out-of-bounds edit shows the error and does not save', async ($, on) => {
  const { ui, fs } = await toReview($, on)
  await ui.press({ key: 'remove-squat' })
  expect(await ui.find({ type: 'Text', text: /Bodyweight squats/ })).toBeFalsy()
  await ui.press({ key: 'accept' })
  expect(await ui.find({ type: 'Text', text: /at least 3 muscle groups/ })).toBeTruthy()
  expect(fs.files.has(`${DIR}/plan.json`)).toBe(false)
  expect(fs.files.has(`${DIR}/config.json`)).toBe(false)
  expect(await ui.find({ type: 'Button', key: 'accept' })).toBeTruthy()
  await ui.unmount()
})

test('review: fell back to premade shows the notice; use premade instead saves premade', async ($, on) => {
  const ctx = await setup($, on, { reply: () => ({ isAnswered: false, reason: 'empty-reply', usage: USAGE }) })
  const ui = await $.ui.mount(PANE)
  await ui.select({ key: 'plan', value: 'custom' })
  await ui.press({ key: 'continue' })
  await ctx.clock.settle()
  expect(await ui.find({ type: 'Text', text: /Claude fumbled the program — using the premade plan/ })).toBeTruthy()
  await ui.press({ key: 'premade' })
  expect(json(ctx.fs, 'plan.json').source).toBe('premade')
  await ui.unmount()
})

test('level change resets progress', async ($, on) => {
  const config = defaultConfig()
  const { fs, clock } = await setup($, on, { config, state: { progress: { squat: 30 } } })
  await ($ as any).command.run({ command: 'swole', args: 'setup' })
  await clock.settle()
  const ui = await $.ui.mount(PANE)
  await ui.select({ key: 'level', value: 'advanced' })
  await ui.press({ key: 'continue' })
  expect(json(fs, 'state.json').progress).toEqual({})
  expect(json(fs, 'config.json').level).toBe('advanced')
  await ui.unmount()
})

test('same level keeps progress', async ($, on) => {
  const config = defaultConfig()
  const { fs, clock } = await setup($, on, { config, state: { progress: { squat: 30 } } })
  await ($ as any).command.run({ command: 'swole', args: 'setup' })
  await clock.settle()
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'continue' })
  expect(json(fs, 'state.json').progress).toEqual({ squat: 30 })
  await ui.unmount()
})

async function repair(
  $: any, on: any, o: { broken: boolean; from: Config['level']; to: Config['level'] },
) {
  const config = { ...defaultConfig(), level: o.from }
  const { fs, clock } = await setup($, on, { config, state: { progress: { squat: 30 }, progressLevel: o.from } })
  if (o.broken) fs.files.set(`${DIR}/config.json`, '{')
  await ($ as any).command.run({ command: 'swole', args: 'setup' })
  await clock.settle()
  const ui = await $.ui.mount(PANE)
  await ui.select({ key: 'level', value: o.to })
  await ui.press({ key: 'continue' })
  const out = { fs, state: json(fs, 'state.json'), config: json(fs, 'config.json') }
  await ui.unmount()
  return out
}

test('setup repairing a broken config at the same level keeps progress', async ($, on) => {
  const r = await repair($, on, { broken: true, from: 'advanced', to: 'advanced' })
  expect(r.config.level).toBe('advanced')
  expect(r.state.progress).toEqual({ squat: 30 })
  expect(r.state.progressLevel).toBe('advanced')
})

test('setup repairing a broken config to a different level resets progress (via matchLevel)', async ($, on) => {
  const r = await repair($, on, { broken: true, from: 'advanced', to: 'beginner' })
  expect(r.config.level).toBe('beginner')
  expect(r.state.progress).toEqual({})
  expect(r.state.progressLevel).toBe('beginner')
})

test('setup with a trusted config changing level resets progress', async ($, on) => {
  const r = await repair($, on, { broken: false, from: 'intermediate', to: 'advanced' })
  expect(r.state.progress).toEqual({})
  expect(r.state.progressLevel).toBe('advanced')
})

test('goal change with a custom plan asks keep or switch', async ($, on) => {
  const config = defaultConfig()
  const plan = { ...JSON.parse(customReply()), source: 'custom' }
  const { fs, clock } = await setup($, on, { config, plan })
  await ($ as any).command.run({ command: 'swole', args: 'setup' })
  await clock.settle()
  const ui = await $.ui.mount(PANE)
  await ui.select({ key: 'goal', value: 'build-muscle' })
  await ui.press({ key: 'continue' })
  expect(await ui.find({ type: 'Button', key: 'keep-plan' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'switch-premade' })).toBeTruthy()
  expect(json(fs, 'config.json').goal).toBe('general-fitness') // nothing saved yet
  await ui.press({ key: 'keep-plan' })
  expect(json(fs, 'config.json').goal).toBe('build-muscle')
  expect(json(fs, 'plan.json').source).toBe('custom')
  expect(json(fs, 'plan.json').goal).toBe('build-muscle') // progression default follows the new goal
  expect(await ui.find({ type: 'Text', text: /Today/ })).toBeTruthy()
  await ui.unmount()
})

test('goal change with a custom plan: switch to premade', async ($, on) => {
  const config = defaultConfig()
  const plan = { ...JSON.parse(customReply()), source: 'custom' }
  const { fs, clock } = await setup($, on, { config, plan })
  await ($ as any).command.run({ command: 'swole', args: 'setup' })
  await clock.settle()
  const ui = await $.ui.mount(PANE)
  await ui.select({ key: 'goal', value: 'build-muscle' })
  await ui.press({ key: 'continue' })
  await ui.press({ key: 'switch-premade' })
  const p = json(fs, 'plan.json')
  expect(p.source).toBe('premade')
  expect(p.goal).toBe('build-muscle')
  await ui.unmount()
})

test('step 5: daily cap, water interval and target, with range hints; blank cap is null', async ($, on) => {
  const { fs } = await setup($, on)
  const ui = await $.ui.mount(PANE)
  for (const key of ['daily-cap', 'water-interval', 'water-target']) expect(await ui.find({ type: 'Input', key })).toBeTruthy()
  await ui.input({ key: 'daily-cap', text: '60', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /whole number from 1 to 50 \(or leave blank\)/ })).toBeTruthy()
  await ui.input({ key: 'daily-cap', text: '12', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /whole number from 1 to 50/ })).toBeFalsy()
  await ui.input({ key: 'water-interval', text: '9', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /whole number from 10 to 480, bro — keeping 60/ })).toBeTruthy()
  await ui.input({ key: 'water-interval', text: '45', kind: 'change' })
  await ui.input({ key: 'water-target', text: '31', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /whole number from 1 to 30, bro — keeping 8/ })).toBeTruthy()
  await ui.press({ key: 'continue' })
  const cfg = json(fs, 'config.json')
  expect(cfg.dailyCap).toBe(12)
  expect(cfg.water).toEqual({ intervalMinutes: 45, target: 8 })
  await ui.unmount()
})

test('step 5: a blank daily cap saves null (the plan\'s target)', async ($, on) => {
  const { fs, clock } = await setup($, on, { config: { ...defaultConfig(), dailyCap: 5 } })
  await ($ as any).command.run({ command: 'swole', args: 'setup' })
  await clock.settle()
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'daily-cap', text: '', kind: 'change' })
  await ui.press({ key: 'continue' })
  expect(json(fs, 'config.json').dailyCap).toBe(null)
  await ui.unmount()
})

test('review: group weight −/+ (0–10) are saved on accept and validated', async ($, on) => {
  const { ui, fs } = await toReview($, on)
  expect(await ui.find({ type: 'Text', text: 'legs weight 1' })).toBeTruthy()
  await ui.press({ key: 'wplus-legs' })
  expect(await ui.find({ type: 'Text', text: 'legs weight 2' })).toBeTruthy()
  await ui.press({ key: 'wminus-mobility' })
  expect(await ui.find({ type: 'Text', text: 'mobility weight 0' })).toBeTruthy()
  await ui.press({ key: 'wminus-push' })
  await ui.press({ key: 'accept' })
  expect(await ui.find({ type: 'Text', text: /at least 3 muscle groups/ })).toBeTruthy()
  expect(fs.files.has(`${DIR}/plan.json`)).toBe(false)
  await ui.press({ key: 'wplus-push' })
  for (let i = 0; i < 12; i++) await ui.press({ key: 'wplus-core' })
  expect(await ui.find({ type: 'Text', text: 'core weight 10' })).toBeTruthy()
  await ui.press({ key: 'accept' })
  expect(json(fs, 'plan.json').groupWeights).toEqual({ push: 1, legs: 2, core: 10, mobility: 0 })
  await ui.unmount()
})

test('a second Continue while designing starts no second model call', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>((r) => { release = r })
  const ctx = await setup($, on, { gate })
  const ui = await $.ui.mount(PANE)
  await ui.select({ key: 'plan', value: 'custom' })
  // both presses land before the Pumping… redraw hides the button
  const first = ui.press({ key: 'continue' })
  const second = ui.press({ key: 'continue' })
  await ctx.clock.settle()
  expect(await ui.find({ type: 'Text', text: 'Pumping…' })).toBeTruthy()
  release()
  await first
  await second
  await ctx.clock.settle()
  expect(ctx.prompts).toHaveLength(1)
  await ui.unmount()
})
