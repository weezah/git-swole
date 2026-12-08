import { amountFor } from './plans'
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

function shiftDay(day: string, delta: number): string {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + delta))
  return dt.toISOString().slice(0, 10)
}

export function streak(events: HistoryEvent[], today: string, setTarget: number, threshold: number): number {
  const usage = new Set<string>(), paused = new Set<string>()
  const done = new Map<string, number>()
  let earliest: string | null = null
  for (const e of events) {
    if (earliest === null || e.day < earliest) earliest = e.day
    if (e.action === 'usage') usage.add(e.day)
    else if (e.action === 'pause') paused.add(e.day)
    else if (e.action === 'done') done.set(e.day, (done.get(e.day) ?? 0) + 1)
  }
  if (earliest === null) return 0
  const need = threshold * setTarget
  const met = (day: string): boolean => (done.get(day) ?? 0) >= need
  let count = 0
  if (!paused.has(today) && met(today)) count++
  for (let day = shiftDay(today, -1); day >= earliest; day = shiftDay(day, -1)) {
    if (paused.has(day) || !usage.has(day)) continue
    if (!met(day)) break
    count++
  }
  return count
}

const BOUND: Record<Unit, number> = { reps: 50, seconds: 120 }
const STEP: Record<Unit, number> = { reps: 1, seconds: 5 }

export function progressionUpdates(
  events: HistoryEvent[], today: string, plan: Plan, state: State,
): Record<string, number> {
  const from = shiftDay(today, -7)
  const shown = new Map<string, number>(), skips = new Map<string, number>()
  for (const e of events) {
    if (e.exerciseId === undefined || e.day < from || e.day >= today) continue
    if (e.action === 'shown') shown.set(e.exerciseId, (shown.get(e.exerciseId) ?? 0) + 1)
    else if (e.action === 'skip') skips.set(e.exerciseId, (skips.get(e.exerciseId) ?? 0) + 1)
  }
  const out: Record<string, number> = {}
  for (const ex of plan.exercises) {
    if ((shown.get(ex.id) ?? 0) < 2 || (skips.get(ex.id) ?? 0) > 0) continue
    const cur = amountFor(ex, plan.level, state)
    const bound = BOUND[ex.unit]
    const next = Math.min(bound, Math.max(cur + STEP[ex.unit], Math.round(cur * 1.1)))
    if (next !== cur) out[ex.id] = next
  }
  return out
}
