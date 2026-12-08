import type { daySummary } from '../core/stats'
import type { Plan } from '../core/types'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export type ProgressionChange = { name: string; from: number; to: number }

function weekday(day: string): string {
  const [y = 1970, m = 1, d = 1] = day.split('-').map(Number)
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? ''
}

/** The end-of-day summary shown in the pane's summary view. Names come from the plan, falling back to the id. */
export function summaryMarkdown(
  summary: ReturnType<typeof daySummary>, day: string, streak: number,
  progressionChanges: ProgressionChange[], plan: Plan,
): string {
  const nameOf = (id: string) => plan.exercises.find((x) => x.id === id)?.name ?? id
  const lines = [`## 🏁 ${weekday(day)}, ${day}`, '']
  for (const r of summary.byExercise) {
    lines.push(`- ${nameOf(r.exerciseId)}: ${r.amount}${r.unit === 'seconds' ? ' s' : ''} (${r.sets} sets)`)
  }
  lines.push('', `💧 Water: ${summary.water}`, '', `Skipped ${summary.skipped} · snoozed ${summary.snoozed}`, '',
    `🔥 Streak: ${streak} days`)
  if (progressionChanges.length > 0) {
    lines.push('')
    for (const c of progressionChanges) lines.push(`Next: ${c.name} ${c.from} → ${c.to}`)
  }
  return lines.join('\n')
}
