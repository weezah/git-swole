import { capFor } from '../core/pacing'
import { dayClassifier, daySummary, shiftDay } from '../core/stats'
import { streakLine } from './copy'
import type { Config, HistoryEvent, Plan, State } from '../core/types'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export type ProgressionChange = { name: string; from: number; to: number }

function weekday(day: string): string {
  const [y = 1970, m = 1, d = 1] = day.split('-').map(Number)
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? ''
}

const MARK = { counted: '✓', broken: '✗', neutral: '–' } as const

/**
 * The 7 days ending at `endDay`, oldest first: weekday initial and the same mark as
 * historyMarkdown (✓ counted, ✗ broken, – neutral). `today` is the real today (never broken).
 */
export function weekStrip(
  events: HistoryEvent[], endDay: string, today: string, setTarget: number, threshold: number,
): string {
  const cls = dayClassifier(events, today, setTarget, threshold)
  const cells: string[] = []
  for (let i = 6; i >= 0; i--) {
    const day = shiftDay(endDay, -i)
    cells.push(`${weekday(day).charAt(0)} ${MARK[cls.mark(day)]}`)
  }
  return `Gains this week: ${cells.join('  ')}`
}

/** The end-of-day summary shown in the pane's summary view. Names come from the plan, falling back to the id. */
export function summaryMarkdown(
  summary: ReturnType<typeof daySummary>, day: string, streak: number,
  progressionChanges: ProgressionChange[], plan: Plan, week: string,
): string {
  const nameOf = (id: string) => plan.exercises.find((x) => x.id === id)?.name ?? id
  const lines = [`## 🏁 ${weekday(day)}, ${day} — gains report`, '']
  for (const r of summary.byExercise) {
    lines.push(`- ${nameOf(r.exerciseId)}: ${r.amount}${r.unit === 'seconds' ? ' s' : ''} (${r.sets} sets)`)
  }
  lines.push('', `💧 Hydration: ${summary.water}. Hydrate or diedrate.`, '', `Skipped ${summary.skipped} · snoozed ${summary.snoozed} (sets skipped are gains forfeited)`, '')
  if (week !== '') lines.push(week, '')
  lines.push(streakLine(streak))
  if (progressionChanges.length > 0) {
    lines.push('')
    for (const c of progressionChanges) lines.push(`Next: ${c.name} ${c.from} → ${c.to}. Progressive overload, bro.`)
  }
  return lines.join('\n')
}

/**
 * The full daily summary for `day`, from history (which must cover the 7 days ending at `day`)
 * and the progression changes the state filed under `day`.
 */
export function dayReport(
  events: HistoryEvent[], day: string, today: string, streak: number,
  snap: { state: State; plan: Plan; config: Config },
): string {
  const { state, plan, config } = snap
  const nameOf = (id: string) => plan.exercises.find((x) => x.id === id)?.name ?? id
  const changes = state.lastProgression.filter((c) => c.day === day)
    .map((c) => ({ name: nameOf(c.id), from: c.from, to: c.to }))
  const week = weekStrip(events, day, today, capFor(config, plan), config.streakThreshold)
  return summaryMarkdown(daySummary(events, day), day, streak, changes, plan, week)
}

/** First day of the history a dayReport for `day` needs. */
export const reportSince = (day: string): string => shiftDay(day, -6)

/** One line per day, newest first: `{day} {done}/{target} 💧{water} {mark}`. */
export function historyMarkdown(
  events: HistoryEvent[], today: string, days: number, setTarget: number, threshold: number,
): string {
  const cls = dayClassifier(events, today, setTarget, threshold)
  const lines: string[] = []
  for (let i = 0; i < days; i++) {
    const day = shiftDay(today, -i)
    lines.push(`${day} ${cls.done(day)}/${setTarget} 💧${daySummary(events, day).water} ${MARK[cls.mark(day)]}`)
  }
  return lines.join('\n')
}
