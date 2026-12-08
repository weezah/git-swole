import { test, expect } from 'claude-code/testing'
import { daySummary, streak, progressionUpdates } from '../src/core/stats'
import { premadePlan } from '../src/core/plans'
import { emptyState } from '../src/core/validate'
import type { HistoryEvent, Plan, State } from '../src/core/types'

const ev = (day: string, action: HistoryEvent['action'], extra: Partial<HistoryEvent> = {}): HistoryEvent =>
  ({ t: Date.parse(day) , day, action, ...extra })
const dones = (day: string, n: number) =>
  Array.from({ length: n }, () => ev(day, 'done', { exerciseId: 'pushup', group: 'push', amount: 10, unit: 'reps' }))

test('summary totals', () => {
  const events: HistoryEvent[] = [
    ev('2026-12-08', 'done', { exerciseId: 'a', group: 'push', amount: 10, unit: 'reps' }),
    ev('2026-12-08', 'done', { exerciseId: 'b', group: 'core', amount: 30, unit: 'seconds' }),
    ev('2026-12-08', 'done', { exerciseId: 'a', group: 'push', amount: 12, unit: 'reps' }),
    ev('2026-12-08', 'skip', { exerciseId: 'c' }), ev('2026-12-08', 'snooze'), ev('2026-12-08', 'snooze'),
    ev('2026-12-08', 'water'), ev('2026-12-08', 'water'), ev('2026-12-08', 'water'),
    ev('2026-12-07', 'done', { exerciseId: 'a', group: 'push', amount: 99, unit: 'reps' }),
  ]
  expect(daySummary(events, '2026-12-08')).toEqual({
    byExercise: [{ exerciseId: 'a', amount: 22, unit: 'reps', sets: 2 }, { exerciseId: 'b', amount: 30, unit: 'seconds', sets: 1 }],
    water: 3, done: 3, skipped: 1, snoozed: 2,
  })
})

test('streak: weekend without usage is neutral', () => {
  // Thu 12-03 and Fri 12-04 good, Sat/Sun no usage, today Mon 12-07
  const events = [ev('2026-12-03', 'usage'), ...dones('2026-12-03', 4), ev('2026-12-04', 'usage'), ...dones('2026-12-04', 4)]
  expect(streak(events, '2026-12-07', 8, 0.5)).toBe(2)
})

test('streak: usage day under 50% breaks', () => {
  const events = [
    ev('2026-12-04', 'usage'), ...dones('2026-12-04', 4),
    ev('2026-12-05', 'usage'), ...dones('2026-12-05', 3),
    ev('2026-12-06', 'usage'), ...dones('2026-12-06', 4),
  ]
  expect(streak(events, '2026-12-07', 8, 0.5)).toBe(1)
})

test('streak: paused day is neutral', () => {
  const events = [
    ev('2026-12-04', 'usage'), ...dones('2026-12-04', 4),
    ev('2026-12-05', 'usage'), ev('2026-12-05', 'pause'),
    ev('2026-12-06', 'usage'), ...dones('2026-12-06', 5),
  ]
  expect(streak(events, '2026-12-07', 8, 0.5)).toBe(2)
})

test('streak: today counts only once at threshold', () => {
  const base = [ev('2026-12-06', 'usage'), ...dones('2026-12-06', 4)]
  expect(streak([...base, ev('2026-12-07', 'usage'), ...dones('2026-12-07', 1)], '2026-12-07', 8, 0.5)).toBe(1)
  expect(streak([...base, ev('2026-12-07', 'usage'), ...dones('2026-12-07', 4)], '2026-12-07', 8, 0.5)).toBe(2)
  expect(streak([], '2026-12-07', 8, 0.5)).toBe(0)
})

function stateWith(p: Record<string, number> = {}): State { return { ...emptyState('2026-12-08'), progress: p } }
function planWith(id: string): Plan {
  const pl = premadePlan('build-muscle', 'beginner', [])
  expect(pl.exercises.some((e) => e.id === id)).toBe(true)
  return pl
}
const shownN = (day: string, id: string, n: number) =>
  Array.from({ length: n }, () => ev(day, 'shown', { exerciseId: id }))
/** n sets shown and each one done. */
const shownDone = (day: string, id: string, n: number) =>
  Array.from({ length: n }, () => [ev(day, 'shown', { exerciseId: id }), ev(day, 'done', { exerciseId: id })]).flat()

test('progression: all done → +10% (12 → 13), min +1 (5 → 6), seconds 30 → 35', () => {
  const plan = premadePlan('build-muscle', 'beginner', [])
  const reps = plan.exercises.find((e) => e.unit === 'reps')!
  const secs = plan.exercises.find((e) => e.unit === 'seconds')!
  const events = [...shownDone('2026-12-05', reps.id, 2), ...shownDone('2026-12-06', secs.id, 3)]
  const mk = (r: number, s: number) => progressionUpdates(events, '2026-12-08', plan, stateWith({ [reps.id]: r, [secs.id]: s }))
  expect(mk(12, 30)).toEqual({ [reps.id]: 13, [secs.id]: 35 })
  expect(mk(5, 60)[reps.id]).toBe(6)
  expect(mk(20, 30)[reps.id]).toBe(22)
  expect(mk(12, 30)[secs.id]).toBe(35)
  expect(mk(12, 100)[secs.id]).toBe(110)
})

test('progression: any skip → no change; once shown or outside window → none', () => {
  const plan = planWith('pushup')
  const id = plan.exercises[0]!.id
  expect(progressionUpdates([...shownDone('2026-12-05', id, 2), ev('2026-12-05', 'skip', { exerciseId: id })], '2026-12-08', plan, stateWith())).toEqual({})
  expect(progressionUpdates(shownDone('2026-12-05', id, 1), '2026-12-08', plan, stateWith())).toEqual({})
  expect(progressionUpdates(shownDone('2026-11-30', id, 3), '2026-12-08', plan, stateWith())).toEqual({})
  expect(progressionUpdates(shownDone('2026-12-08', id, 3), '2026-12-08', plan, stateWith())).toEqual({})
  expect(Object.keys(progressionUpdates(shownDone('2026-11-30', id, 3), '2026-12-08', plan, stateWith()))).toEqual([])
  expect(Object.keys(progressionUpdates(shownDone('2026-12-01', id, 3), '2026-12-08', plan, stateWith()))).toEqual([id])
})

test('progression: never above 50 reps', () => {
  const plan = premadePlan('build-muscle', 'beginner', [])
  const reps = plan.exercises.find((e) => e.unit === 'reps')!
  const events = shownDone('2026-12-05', reps.id, 2)
  expect(progressionUpdates(events, '2026-12-08', plan, stateWith({ [reps.id]: 48 }))[reps.id]).toBe(50)
  expect(progressionUpdates(events, '2026-12-08', plan, stateWith({ [reps.id]: 50 }))).toEqual({})
  expect(progressionUpdates(events, '2026-12-08', plan, stateWith({ [reps.id]: 70 }))[reps.id]).toBe(50)
})

test('progression: a shown set that was neither done nor skipped (ignored) blocks it', () => {
  const plan = planWith('pushup')
  const id = plan.exercises[0]!.id
  // 3 shown, 2 done, 0 skipped: one set was ignored (rolled away at day end)
  const events = [...shownDone('2026-12-05', id, 2), ...shownN('2026-12-06', id, 1)]
  expect(progressionUpdates(events, '2026-12-08', plan, stateWith())).toEqual({})
  // shown only, never done
  expect(progressionUpdates(shownN('2026-12-05', id, 3), '2026-12-08', plan, stateWith())).toEqual({})
})

test('streak: a paused day that met the threshold counts (paused then resumed)', () => {
  const events = [
    ev('2026-12-05', 'usage'), ...dones('2026-12-05', 4),
    ev('2026-12-06', 'usage'), ev('2026-12-06', 'pause'), ...dones('2026-12-06', 4),
  ]
  expect(streak(events, '2026-12-07', 8, 0.5)).toBe(2)
  // paused today but already at the threshold
  expect(streak([ev('2026-12-07', 'pause'), ...dones('2026-12-07', 4)], '2026-12-07', 8, 0.5)).toBe(1)
})
