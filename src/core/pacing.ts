import { dayStart } from './day'
import type { Config, Plan, State } from './types'

const MIN = 60_000

export function capFor(config: Config, plan: Plan): number {
  return config.dailyCap ?? plan.dailySets
}

export function isDue(input: {
  config: Config; plan: Plan; state: State; now: number; trigger: 'prompt' | 'long-task'
}): boolean {
  const { config, plan, state, now, trigger } = input
  if (state.pausedDay === state.day) return false
  if (state.pending !== null) return false
  if (state.resolvedToday >= capFor(config, plan)) return false
  const p = config.pacing
  switch (p.mode) {
    case 'prompts':
      return state.promptsSinceLast >= p.everyN
    case 'time': {
      if (trigger !== 'prompt') return false
      const ref = state.lastResolvedAt ?? dayStart(state.day, config.dayStartsAtHour)
      return now - ref >= p.minutes * MIN
    }
    case 'long-task':
      return trigger === 'long-task'
  }
}

export function isWaterDue(config: Config, state: State, now: number): boolean {
  const { count, lastAt, remindedAt } = state.water
  if (count >= config.water.target) return false
  const ref = lastAt ?? dayStart(state.day, config.dayStartsAtHour)
  if (now - ref < config.water.intervalMinutes * MIN) return false
  return remindedAt === null || remindedAt < ref
}
