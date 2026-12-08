import { dayKey, dayStart } from '../core/day'
import { isDue } from '../core/pacing'
import { pickNext } from '../core/scheduler'
import { progressionUpdates } from '../core/stats'
import { emptyState } from '../core/validate'
import type { Config, Group, HistoryEvent, Pending, Plan, State, Unit } from '../core/types'
import type { Storage } from '../io/storage'

export type Ctx = { storage: Storage; config: Config; plan: Plan; now: number }

const DAY_MS = 86_400_000
const BOUNDS: Record<Unit, [number, number]> = { reps: [1, 50], seconds: [5, 120] }

const progressionOn = (config: Config, plan: Plan): boolean =>
  config.progression ?? plan.goal === 'build-muscle'

function progressionDue(state: State, today: string, config: Config, plan: Plan): boolean {
  if (!progressionOn(config, plan)) return false
  if (state.lastProgressionDay === null) return true
  const days = Math.round((dayStart(today, 0) - dayStart(state.lastProgressionDay, 0)) / DAY_MS)
  return days >= 7
}

/**
 * Pure. Builds the state for a new day from the previous one. `offerSummaryFor`
 * is the previous active day (not literally "yesterday"). Returns the state
 * unchanged (offerSummaryFor null) if it is already `today`.
 */
export function rollState(
  state: State, today: string, ctx: { config: Config; plan: Plan; events: HistoryEvent[] },
): { state: State; offerSummaryFor: string | null } {
  if (state.day === today) return { state, offerSummaryFor: null }
  const next: State = {
    ...emptyState(today),
    progress: { ...state.progress },
    lastDoneAt: { ...state.lastDoneAt },
    lastProgressionDay: state.lastProgressionDay,
    summaryOfferedFor: state.day,
  }
  if (progressionDue(state, today, ctx.config, ctx.plan)) {
    Object.assign(next.progress, progressionUpdates(ctx.events, today, ctx.plan, state))
    next.lastProgressionDay = today
  }
  return { state: next, offerSummaryFor: state.day }
}

/** Reads history (outside the CAS fn) only when a rollover with progression is likely. */
async function prefetchEvents(ctx: Ctx, today: string): Promise<HistoryEvent[]> {
  const s = await ctx.storage.loadState(ctx.config)
  if (s.day === today || !progressionDue(s, today, ctx.config, ctx.plan)) return []
  const since = dayKey(dayStart(today, 0) - 7 * DAY_MS + 12 * 3_600_000, 0)
  return ctx.storage.readHistory(since)
}

export type Step<T> = (s: State, log: (e: Omit<HistoryEvent, 't' | 'day'>) => void) => { state: State; value: T } | null

/**
 * One atomic state transition: roll the day if needed, apply `step`, write once,
 * then append history only if our write landed.
 */
export async function transact<T>(
  ctx: Ctx, fallback: T, step: Step<T>,
): Promise<{ value: T; offerSummaryFor: string | null }> {
  const today = dayKey(ctx.now, ctx.config.dayStartsAtHour)
  const events = await prefetchEvents(ctx, today)
  const out = await ctx.storage.mutateState(ctx.config, (cur) => {
    const rolled = rollState(cur, today, { config: ctx.config, plan: ctx.plan, events })
    const log: HistoryEvent[] = []
    const r = step(rolled.state, (e) => log.push({ ...e, t: ctx.now, day: today }))
    if (r === null) {
      if (rolled.state === cur) return null
      return { state: rolled.state, result: { value: fallback, offerSummaryFor: rolled.offerSummaryFor, log: [] as HistoryEvent[] } }
    }
    return { state: r.state, result: { value: r.value, offerSummaryFor: rolled.offerSummaryFor, log } }
  })
  if (out === null) return { value: fallback, offerSummaryFor: null }
  await ctx.storage.appendHistory(out.log)
  return { value: out.value, offerSummaryFor: out.offerSummaryFor }
}

export function makePending(
  ctx: Ctx, state: State, excludeGroups?: Group[],
): Pending | null {
  const pick = pickNext(ctx.plan, state, excludeGroups ? { excludeGroups } : undefined)
  if (pick === null) return null
  const [lo, hi] = BOUNDS[pick.exercise.unit]
  return {
    exerciseId: pick.exercise.id, group: pick.exercise.group,
    amount: Math.min(hi, Math.max(lo, Math.round(pick.amount))),
    unit: pick.exercise.unit, shownAt: ctx.now, snoozedUntil: null,
  }
}

/** Surface within an existing transition. Returns the new state and pending, or null if not due. */
export function surfaceStep(
  ctx: Ctx, s: State, trigger: 'prompt' | 'long-task',
  log: (e: Omit<HistoryEvent, 't' | 'day'>) => void, excludeGroups?: Group[],
): { state: State; pending: Pending } | null {
  if (!isDue({ config: ctx.config, plan: ctx.plan, state: s, now: ctx.now, trigger })) return null
  const pending = makePending(ctx, s, excludeGroups)
  if (pending === null) return null
  log({ action: 'shown', exerciseId: pending.exerciseId, group: pending.group, amount: pending.amount, unit: pending.unit })
  return { state: { ...s, pending }, pending }
}

/** Returns the new Pending only if this call's write landed and created it. */
export async function trySurface(ctx: Ctx, trigger: 'prompt' | 'long-task'): Promise<Pending | null> {
  const r = await transact<Pending | null>(ctx, null, (s, log) => {
    const out = surfaceStep(ctx, s, trigger, log)
    return out === null ? null : { state: out.state, value: out.pending }
  })
  return r.value
}
