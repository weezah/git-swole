import { test, expect } from 'claude-code/testing'
import { capFor, isDue, isWaterDue } from '../src/core/pacing'
import { defaultConfig, emptyState } from '../src/core/validate'
import { dayStart } from '../src/core/day'
import { premadePlan } from '../src/core/plans'
import type { Config, Pending, State } from '../src/core/types'

const DAY = '2026-12-08'
const plan = premadePlan('general-fitness', 'beginner', [])
const cfg = (over: Partial<Config> = {}): Config => ({ ...defaultConfig(), ...over })
const st = (over: Partial<State> = {}): State => ({ ...emptyState(DAY), ...over })
const MIN = 60_000
const start = dayStart(DAY, 4)
const pend: Pending = { exerciseId: 'x', group: 'push', amount: 5, unit: 'reps', shownAt: start, snoozedUntil: null }

test('time mode waits 40 min', () => {
  const config = cfg({ pacing: { mode: 'time', minutes: 40 } })
  const state = st({ lastResolvedAt: start + 60 * MIN })
  expect(isDue({ config, plan, state, now: start + 60 * MIN + 39 * MIN, trigger: 'prompt' })).toBe(false)
  expect(isDue({ config, plan, state, now: start + 60 * MIN + 40 * MIN, trigger: 'prompt' })).toBe(true)
  expect(isDue({ config, plan, state, now: start + 200 * MIN, trigger: 'long-task' })).toBe(false)
  expect(isDue({ config, plan, state: st(), now: start + 40 * MIN, trigger: 'prompt' })).toBe(true)
  expect(isDue({ config, plan, state: st(), now: start + 39 * MIN, trigger: 'prompt' })).toBe(false)
})

test('prompts mode counts prompts', () => {
  const config = cfg({ pacing: { mode: 'prompts', everyN: 5 } })
  expect(isDue({ config, plan, state: st({ promptsSinceLast: 4 }), now: start, trigger: 'prompt' })).toBe(false)
  expect(isDue({ config, plan, state: st({ promptsSinceLast: 5 }), now: start, trigger: 'prompt' })).toBe(true)
})

test('long-task only fires on long-task trigger', () => {
  const config = cfg({ pacing: { mode: 'long-task', seconds: 60 } })
  expect(isDue({ config, plan, state: st(), now: start, trigger: 'prompt' })).toBe(false)
  expect(isDue({ config, plan, state: st(), now: start, trigger: 'long-task' })).toBe(true)
})

test('cap blocks after 8 resolved', () => {
  const config = cfg({ pacing: { mode: 'prompts', everyN: 1 } })
  expect(capFor(config, plan)).toBe(8)
  expect(capFor(cfg({ dailyCap: 3 }), plan)).toBe(3)
  const base = { config, plan, now: start, trigger: 'prompt' as const }
  expect(isDue({ ...base, state: st({ promptsSinceLast: 9, resolvedToday: 7 }) })).toBe(true)
  expect(isDue({ ...base, state: st({ promptsSinceLast: 9, resolvedToday: 8 }) })).toBe(false)
})

test('snoozed pending blocks a new surface', () => {
  const config = cfg({ pacing: { mode: 'prompts', everyN: 1 } })
  const state = st({ promptsSinceLast: 9, pending: { ...pend, snoozedUntil: start + 10 * MIN } })
  expect(isDue({ config, plan, state, now: start + 20 * MIN, trigger: 'prompt' })).toBe(false)
})

test('paused day blocks', () => {
  const config = cfg({ pacing: { mode: 'prompts', everyN: 1 } })
  expect(isDue({ config, plan, state: st({ promptsSinceLast: 9, pausedDay: DAY }), now: start, trigger: 'prompt' })).toBe(false)
  expect(isDue({ config, plan, state: st({ promptsSinceLast: 9, pausedDay: '2026-12-07' }), now: start, trigger: 'prompt' })).toBe(true)
})

test('water due after 60 min, not after 8 glasses', () => {
  const config = cfg()
  const s = st({ water: { count: 2, lastAt: start + 10 * MIN, remindedAt: null } })
  expect(isWaterDue(config, s, start + 69 * MIN)).toBe(false)
  expect(isWaterDue(config, s, start + 70 * MIN)).toBe(true)
  expect(isWaterDue(config, st({ water: { count: 8, lastAt: start, remindedAt: null } }), start + 500 * MIN)).toBe(false)
  expect(isWaterDue(config, st(), start + 59 * MIN)).toBe(false)
  expect(isWaterDue(config, st(), start + 60 * MIN)).toBe(true)
  const reminded = st({ water: { count: 2, lastAt: start + 10 * MIN, remindedAt: start + 71 * MIN } })
  expect(isWaterDue(config, reminded, start + 200 * MIN)).toBe(false)
  const drankAfter = st({ water: { count: 3, lastAt: start + 100 * MIN, remindedAt: start + 71 * MIN } })
  expect(isWaterDue(config, drankAfter, start + 160 * MIN)).toBe(true)
})
