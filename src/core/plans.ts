import type { Exercise, Goal, Group, Level, Limit, Plan, State, Tag } from './types'
import { LIBRARY } from './library'

const LIMIT_TAG: Record<Limit, Tag> = {
  'no-floor': 'floor', 'no-equipment': 'equipment', 'no-jumping': 'jumping',
}

export function filterByLimits(exs: readonly Exercise[], limits: Limit[]): Exercise[] {
  const banned = limits.map((l) => LIMIT_TAG[l])
  return exs.filter((e) => !e.tags.some((t) => banned.includes(t)))
}

const WEIGHTS: Record<Goal, Partial<Record<Group, number>>> = {
  'build-muscle': { push: 3, pull: 2, legs: 3, core: 2, mobility: 1 },
  'general-fitness': { push: 2, pull: 2, legs: 2, core: 2, mobility: 2, cardio: 1 },
  'move-more': { legs: 2, mobility: 3, cardio: 2, push: 1, core: 1 },
}
const DAILY_SETS: Record<Goal, number> = { 'build-muscle': 8, 'general-fitness': 8, 'move-more': 12 }

export function premadePlan(goal: Goal, level: Level, limits: Limit[]): Plan {
  let pool = filterByLimits(LIBRARY, limits)
  if (goal === 'move-more') pool = pool.filter((e) => e.tags.includes('standing'))
  return {
    version: 1, goal, level, source: 'premade',
    exercises: pool.map((e) => ({ ...e, base: { ...e.base }, tags: [...e.tags] })),
    groupWeights: { ...WEIGHTS[goal] },
    dailySets: DAILY_SETS[goal],
  }
}

export function amountFor(ex: Exercise, level: Level, state: Pick<State, 'progress'>): number {
  return state.progress[ex.id] ?? ex.base[level]
}
