import { amountFor } from './plans'
import { UNIT_BOUNDS, UNIT_STEP } from './validate'
import type { HistoryEvent, Plan, State, Unit } from './types'

export function daySummary(events: HistoryEvent[], day: string): {
  byExercise: { exerciseId: string; amount: number; unit: Unit; sets: number }[]
  water: number; done: number; skipped: number; snoozed: number
} {
  const by = new Map<string, { exerciseId: string; amount: number; unit: Unit; sets: number }>()
  let water = 0, done = 0, skipped = 0, snoozed = 0
  for (const e of events) {
    if (e.day !== day) continue
    if (e.action === 'water') water++
    else if (e.action === 'skip') skipped++
    else if (e.action === 'snooze') snoozed++
    else if (e.action === 'done') {
      done++
      if (e.exerciseId === undefined || e.unit === undefined) continue
      const row = by.get(e.exerciseId) ?? { exerciseId: e.exerciseId, amount: 0, unit: e.unit, sets: 0 }
      row.amount += e.amount ?? 0
      row.sets++
      by.set(e.exerciseId, row)
    }
  }
  return { byExercise: [...by.values()], water, done, skipped, snoozed }
}

export function shiftDay(day: string, delta: number): string {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + delta))
  return dt.toISOString().slice(0, 10)
}

export type DayMark = 'counted' | 'broken' | 'neutral'

/**
 * The one place the counted/broken/neutral rules live. A day at or above the threshold is
 * counted (even if it was paused at some point); otherwise paused days and past days without
 * usage are neutral, and a past usage day below it is broken. Today is never broken (it is
 * still in progress).
 */
export function dayClassifier(events: HistoryEvent[], today: string, setTarget: number, threshold: number): {
  earliest: string | null; done(day: string): number; mark(day: string): DayMark
} {
  const usage = new Set<string>(), paused = new Set<string>()
  const doneBy = new Map<string, number>()
  let earliest: string | null = null
  for (const e of events) {
    if (earliest === null || e.day < earliest) earliest = e.day
    if (e.action === 'usage') usage.add(e.day)
    else if (e.action === 'pause') paused.add(e.day)
    else if (e.action === 'done') doneBy.set(e.day, (doneBy.get(e.day) ?? 0) + 1)
  }
  const need = threshold * setTarget
  const done = (day: string): number => doneBy.get(day) ?? 0
  const mark = (day: string): DayMark => {
    if (done(day) >= need) return 'counted'
    if (paused.has(day) || day === today || !usage.has(day)) return 'neutral'
    return 'broken'
  }
  return { earliest, done, mark }
}

export function streak(events: HistoryEvent[], today: string, setTarget: number, threshold: number): number {
  const { earliest, mark } = dayClassifier(events, today, setTarget, threshold)
  if (earliest === null) return 0
  let count = mark(today) === 'counted' ? 1 : 0
  for (let day = shiftDay(today, -1); day >= earliest; day = shiftDay(day, -1)) {
    const m = mark(day)
    if (m === 'broken') break
    if (m === 'counted') count++
  }
  return count
}

export function progressionUpdates(
  events: HistoryEvent[], today: string, plan: Plan, state: State,
): Record<string, number> {
  const from = shiftDay(today, -7)
  const count = { shown: new Map<string, number>(), done: new Map<string, number>(), skip: new Map<string, number>() }
  for (const e of events) {
    if (e.exerciseId === undefined || e.day < from || e.day >= today) continue
    if (e.action === 'shown' || e.action === 'done' || e.action === 'skip') {
      const m = count[e.action]
      m.set(e.exerciseId, (m.get(e.exerciseId) ?? 0) + 1)
    }
  }
  const out: Record<string, number> = {}
  for (const ex of plan.exercises) {
    // Every set shown in the window was done: none skipped, none ignored, at least 2 shown.
    const shown = count.shown.get(ex.id) ?? 0
    if (shown < 2 || (count.skip.get(ex.id) ?? 0) > 0 || (count.done.get(ex.id) ?? 0) !== shown) continue
    const cur = amountFor(ex, plan.level, state)
    const bound = UNIT_BOUNDS[ex.unit][1]
    const next = Math.min(bound, Math.max(cur + UNIT_STEP[ex.unit], Math.round(cur * 1.1)))
    if (next !== cur) out[ex.id] = next
  }
  return out
}
