import { test, expect } from 'claude-code/testing'
import { validatePlan, validateConfig, defaultConfig, emptyState, parseState } from '../src/core/validate'
import { premadePlan } from '../src/core/plans'
import type { Goal, Level, Limit, Plan } from '../src/core/types'

const GOALS: Goal[] = ['build-muscle', 'general-fitness', 'move-more']
const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced']

function at<T>(a: T[], i: number): T {
  const v = a[i]
  if (v === undefined) throw new Error(`no element ${i}`)
  return v
}
function clone(p: Plan): Plan { return JSON.parse(JSON.stringify(p)) as Plan }
function errorsOf(input: unknown, limits: Limit[] = []): string[] {
  const r = validatePlan(input, limits)
  return r.ok ? [] : r.errors
}

test('accepts every premade plan', () => {
  for (const g of GOALS) for (const l of LEVELS) for (const lim of [[], ['no-floor'], ['no-floor', 'no-equipment', 'no-jumping']] as Limit[][]) {
    const r = validatePlan(premadePlan(g, l, lim), lim)
    expect(r.ok).toBe(true)
  }
})

test('rejects reps 0 and 51, seconds 4 and 121', () => {
  const p = clone(premadePlan('general-fitness', 'beginner', []))
  const reps = p.exercises.filter((e) => e.unit === 'reps')
  const secs = p.exercises.filter((e) => e.unit === 'seconds')
  at(reps, 0).base.beginner = 0
  at(reps, 1).base.advanced = 51
  at(secs, 0).base.beginner = 4
  at(secs, 1).base.intermediate = 121
  const errs = errorsOf(p)
  expect(errs.length).toBe(4)
  const i = p.exercises.indexOf(at(reps, 1))
  expect(errs.includes(`exercises[${i}].base.advanced: 51 reps is above 50`)).toBe(true)
  expect(errs.some((e) => e.includes('base.beginner: 0 reps is below 1'))).toBe(true)
  expect(errs.some((e) => e.includes('4 seconds is below 5'))).toBe(true)
  expect(errs.some((e) => e.includes('121 seconds is above 120'))).toBe(true)
})

test('rejects floor exercise under no-floor', () => {
  const p = premadePlan('general-fitness', 'beginner', [])
  const errs = errorsOf(p, ['no-floor'])
  expect(errs.length > 0).toBe(true)
  expect(errs.some((e) => e.includes('floor') && e.includes('no-floor'))).toBe(true)
})

test('rejects plan covering 2 groups', () => {
  const p = clone(premadePlan('general-fitness', 'beginner', []))
  p.exercises = p.exercises.filter((e) => e.group === 'push' || e.group === 'legs')
  p.groupWeights = { push: 1, legs: 1 }
  const errs = errorsOf(p)
  expect(errs.some((e) => e.includes('at least 3'))).toBe(true)
})

test('weight-zero groups do not count toward coverage', () => {
  const p = clone(premadePlan('general-fitness', 'beginner', []))
  p.groupWeights = { push: 1, legs: 1, core: 0, pull: 0, mobility: 0, cardio: 0 }
  expect(errorsOf(p).some((e) => e.includes('at least 3'))).toBe(true)
})

test('rejects non-object / missing exercises with readable errors', () => {
  for (const bad of ['nope', null, 42, [], {}, { version: 1 }]) {
    const errs = errorsOf(bad)
    expect(errs.length > 0).toBe(true)
    for (const e of errs) expect(typeof e === 'string' && e.length > 0).toBe(true)
  }
  expect(at(errorsOf('nope'), 0).includes('plan')).toBe(true)
  expect(errorsOf({ version: 1 }).some((e) => e.includes('exercises'))).toBe(true)
})

test('collects shape errors: ids, enums, weights, dailySets', () => {
  const p = clone(premadePlan('general-fitness', 'beginner', []))
  at(p.exercises, 1).id = at(p.exercises, 0).id
  at(p.exercises, 2).name = ''
  ;(at(p.exercises, 3) as { group: string }).group = 'arms'
  ;(at(p.exercises, 4) as { tags: string[] }).tags = ['bogus']
  p.groupWeights = { push: -1 }
  p.dailySets = 0
  ;(p as { goal: string }).goal = 'x'
  const errs = errorsOf(p)
  expect(errs.some((e) => e.startsWith('exercises[1].id') && e.includes('duplicate'))).toBe(true)
  expect(errs.some((e) => e.startsWith('exercises[2].name'))).toBe(true)
  expect(errs.some((e) => e.startsWith('exercises[3].group'))).toBe(true)
  expect(errs.some((e) => e.startsWith('exercises[4].tags'))).toBe(true)
  expect(errs.some((e) => e.startsWith('groupWeights.push'))).toBe(true)
  expect(errs.some((e) => e.startsWith('dailySets'))).toBe(true)
  expect(errs.some((e) => e.startsWith('goal'))).toBe(true)
})

test('validateConfig({}) equals defaultConfig()', () => {
  expect(validateConfig({})).toEqual(defaultConfig())
  expect(defaultConfig()).toEqual({
    version: 1, goal: 'general-fitness', level: 'beginner', limits: [], notes: '',
    pacing: { mode: 'time', minutes: 40 }, dailyCap: null, snoozeMinutes: 10,
    water: { intervalMinutes: 60, target: 8 }, streakThreshold: 0.5, progression: null, dayStartsAtHour: 4,
  })
})

test('validateConfig never throws on junk', () => {
  for (const j of ['x', null, 3, [], undefined]) expect(validateConfig(j)).toEqual(defaultConfig())
})

test('validateConfig keeps valid user fields and replaces invalid ones', () => {
  const c = validateConfig({
    goal: 'build-muscle', level: 'wizard', limits: ['no-floor', 'bogus'],
    notes: 'bad knee', pacing: { mode: 'prompts', everyN: 5 },
    dailyCap: 0, snoozeMinutes: 15, water: { intervalMinutes: 5, target: 10 },
    streakThreshold: 0.8, progression: true, dayStartsAtHour: 24, extra: 1,
  })
  expect(c.goal).toBe('build-muscle')
  expect(c.level).toBe('beginner')
  expect(c.limits).toEqual(['no-floor'])
  expect(c.notes).toBe('bad knee')
  expect(c.pacing).toEqual({ mode: 'prompts', everyN: 5 })
  expect(c.dailyCap).toBe(null)
  expect(c.snoozeMinutes).toBe(15)
  expect(c.water).toEqual({ intervalMinutes: 60, target: 8 })
  expect(c.streakThreshold).toBe(0.8)
  expect(c.progression).toBe(true)
  expect(c.dayStartsAtHour).toBe(4)
  expect('extra' in c).toBe(false)
})

test('validateConfig validates pacing as a unit and bounds', () => {
  expect(validateConfig({ pacing: { mode: 'time', minutes: 4 } }).pacing).toEqual({ mode: 'time', minutes: 40 })
  expect(validateConfig({ pacing: { mode: 'long-task', seconds: 9 } }).pacing).toEqual({ mode: 'time', minutes: 40 })
  expect(validateConfig({ pacing: { mode: 'long-task', seconds: 90 } }).pacing).toEqual({ mode: 'long-task', seconds: 90 })
  expect(validateConfig({ pacing: { mode: 'prompts', everyN: 101 } }).pacing).toEqual({ mode: 'time', minutes: 40 })
  expect(validateConfig({ pacing: 'x' }).pacing).toEqual({ mode: 'time', minutes: 40 })
  expect(validateConfig({ dailyCap: 50, notes: 'x'.repeat(1001), dayStartsAtHour: 0, progression: 'yes' }))
    .toEqual({ ...defaultConfig(), dailyCap: 50, dayStartsAtHour: 0 })
})

test('emptyState has the right shape', () => {
  const s = emptyState('2026-12-08')
  expect(s).toEqual({
    version: 1, day: '2026-12-08', pending: null, lastResolvedAt: null, promptsSinceLast: 0,
    resolvedToday: 0, doneByGroup: {}, lastGroup: null, lastDoneAt: {}, progress: {},
    lastProgressionDay: null, water: { count: 0, lastAt: null, remindedAt: null },
    pausedDay: null, summaryOfferedFor: null, summaryDueFor: null, usageLoggedDay: null,
    lastProgression: [], progressLevel: null,
  })
})

test("parseState('garbage') is emptyState; valid state round-trips; bad field resets", () => {
  expect(parseState('garbage', '2026-12-08')).toEqual(emptyState('2026-12-08'))
  expect(parseState(null, '2026-12-08')).toEqual(emptyState('2026-12-08'))
  const s = {
    ...emptyState('2026-12-01'), resolvedToday: 3, doneByGroup: { push: 2 }, lastGroup: 'push',
    progress: { squat: 12 }, pending: { exerciseId: 'squat', group: 'legs', amount: 10, unit: 'reps', shownAt: 5, snoozedUntil: null },
  }
  expect(parseState(s, '2026-12-08')).toEqual(s)
  // a bad field resets the day's state, but progress survives (salvaged on its own)
  const reset = { ...emptyState('2026-12-08'), progress: { squat: 12 } }
  expect(parseState({ ...s, resolvedToday: 'x' }, '2026-12-08')).toEqual(reset)
  expect(parseState({ ...s, doneByGroup: { arms: 1 } }, '2026-12-08')).toEqual(reset)
  expect(parseState({ ...s, pending: { exerciseId: 'a' } }, '2026-12-08')).toEqual(reset)
})

test('parseState: older files without lastProgression / progressLevel get defaults', () => {
  const { lastProgression: _a, progressLevel: _b, ...old } = { ...emptyState('2026-12-08'), progress: { squat: 12 } }
  const s = parseState(old, '2026-12-08')
  expect(s.lastProgression).toEqual([])
  expect(s.progressLevel).toBe(null)
  expect(s.progress).toEqual({ squat: 12 })
  const lp = [{ id: 'squat', from: 10, to: 11, day: '2026-12-07' }]
  const full = { ...emptyState('2026-12-08'), lastProgression: lp, progressLevel: 'advanced' }
  expect(parseState(full, '2026-12-08')).toEqual(full)
  expect(parseState({ ...full, progressLevel: 'expert' }, '2026-12-08').progressLevel).toBe(null)
  expect(parseState({ ...full, lastProgression: [{ id: 1 }] }, '2026-12-08').lastProgression).toEqual([])
})

test('parseState salvages progress fields one by one when the state as a whole is invalid', () => {
  const lp = [{ id: 'squat', from: 10, to: 11, day: '2026-12-07' }]
  const bad = {
    ...emptyState('2026-12-01'), resolvedToday: -1,
    progress: { squat: 11 }, lastDoneAt: { squat: 99 }, lastProgressionDay: '2026-12-07',
    progressLevel: 'intermediate', lastProgression: lp,
  }
  expect(parseState(bad, '2026-12-08')).toEqual({
    ...emptyState('2026-12-08'),
    progress: { squat: 11 }, lastDoneAt: { squat: 99 }, lastProgressionDay: '2026-12-07',
    progressLevel: 'intermediate', lastProgression: lp,
  })
  // each salvaged field is checked on its own
  const mixed = parseState({ ...bad, progress: { squat: 'x' }, lastDoneAt: 'nope' }, '2026-12-08')
  expect(mixed.progress).toEqual({})
  expect(mixed.lastDoneAt).toEqual({})
  expect(mixed.progressLevel).toBe('intermediate')
  expect(mixed.lastProgressionDay).toBe('2026-12-07')
})
