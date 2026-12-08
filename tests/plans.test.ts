import { test, expect } from 'claude-code/testing'
import { LIBRARY } from '../src/core/library'
import { filterByLimits, premadePlan, amountFor } from '../src/core/plans'
import { GROUPS } from '../src/core/types'
import type { Goal, Level, Limit } from '../src/core/types'

const GOALS: Goal[] = ['build-muscle', 'general-fitness', 'move-more']
const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced']
const LIMIT_SETS: Limit[][] = [0, 1, 2, 3, 4, 5, 6, 7].map((m) =>
  (['no-floor', 'no-equipment', 'no-jumping'] as Limit[]).filter((_, i) => m & (1 << i)))

test('every group has ≥3 exercises', () => {
  for (const g of GROUPS) expect(LIBRARY.filter((e) => e.group === g).length >= 3).toBe(true)
})

test('library structure rules hold', () => {
  expect(LIBRARY.length >= 24).toBe(true)
  expect(new Set(LIBRARY.map((e) => e.id)).size).toBe(LIBRARY.length)
  for (const g of GROUPS) {
    const ex = LIBRARY.filter((e) => e.group === g)
    if (g !== 'cardio') {
      expect(ex.filter((e) => e.tags.includes('desk-friendly') && e.tags.includes('standing')).length >= 2).toBe(true)
    }
    if (g !== 'core') expect(ex.some((e) => !e.tags.includes('floor'))).toBe(true)
  }
})

test('all library entries pass bounds', () => {
  for (const e of LIBRARY) {
    const [lo, hi] = e.unit === 'reps' ? [1, 50] : [5, 120]
    const { beginner: b, intermediate: i, advanced: a } = e.base
    expect(b <= i && i <= a).toBe(true)
    expect(b >= lo && a <= hi).toBe(true)
    expect(e.glyph.length > 0 && e.name.length > 0).toBe(true)
  }
})

test('no-floor removes floor-tagged', () => {
  const out = filterByLimits(LIBRARY, ['no-floor'])
  expect(out.length < LIBRARY.length).toBe(true)
  expect(out.some((e) => e.tags.includes('floor'))).toBe(false)
})

test('no-equipment and no-jumping filter their tags', () => {
  expect(filterByLimits(LIBRARY, ['no-equipment']).some((e) => e.tags.includes('equipment'))).toBe(false)
  expect(filterByLimits(LIBRARY, ['no-jumping']).some((e) => e.tags.includes('jumping'))).toBe(false)
  expect(filterByLimits(LIBRARY, []).length).toBe(LIBRARY.length)
})

test('premade weights and dailySets match the brief', () => {
  const b = premadePlan('build-muscle', 'beginner', [])
  expect(b.groupWeights).toEqual({ push: 3, pull: 2, legs: 3, core: 2, mobility: 1 })
  expect(b.dailySets).toBe(8)
  expect(b.source).toBe('premade')
  expect(b.version).toBe(1)
  const g = premadePlan('general-fitness', 'advanced', [])
  expect(g.groupWeights).toEqual({ push: 2, pull: 2, legs: 2, core: 2, mobility: 2, cardio: 1 })
  expect(g.dailySets).toBe(8)
  const m = premadePlan('move-more', 'intermediate', [])
  expect(m.groupWeights).toEqual({ legs: 2, mobility: 3, cardio: 2, push: 1, core: 1 })
  expect(m.dailySets).toBe(12)
})

test('move-more plan only has standing exercises', () => {
  const p = premadePlan('move-more', 'beginner', [])
  expect(p.exercises.length > 0).toBe(true)
  expect(p.exercises.every((e) => e.tags.includes('standing'))).toBe(true)
})

test('premade plan covers ≥3 groups for every goal × level × limits combination', () => {
  for (const goal of GOALS) for (const level of LEVELS) for (const limits of LIMIT_SETS) {
    const p = premadePlan(goal, level, limits)
    const covered = new Set(
      p.exercises.filter((e) => (p.groupWeights[e.group] ?? 0) > 0).map((e) => e.group))
    expect(covered.size >= 3).toBe(true)
    expect(p.exercises.length).toBe(filterByLimits(p.exercises, limits).length)
  }
})

test('amountFor prefers state.progress', () => {
  const ex = LIBRARY[0]!
  expect(amountFor(ex, 'intermediate', { progress: {} })).toBe(ex.base.intermediate)
  expect(amountFor(ex, 'intermediate', { progress: { [ex.id]: 17 } })).toBe(17)
})

test('dips are desk-edge dips, not desk-friendly chair dips (rolling chairs)', () => {
  const dip = LIBRARY.find((e) => e.id === 'tricep-dip')!
  expect(dip.name.startsWith('Desk-edge dips')).toBe(true)
  expect(dip.tags.includes('desk-friendly')).toBe(false)
})
