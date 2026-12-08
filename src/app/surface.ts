import { dayKey, dayStart } from '../core/day'
import { isDue } from '../core/pacing'
import { pickNext } from '../core/scheduler'
import { amountFor } from '../core/plans'
import { progressionUpdates, shiftDay } from '../core/stats'
import { emptyState, UNIT_BOUNDS } from '../core/validate'
import type { Config, Group, HistoryEvent, Level, Pending, Plan, State } from '../core/types'
import type { Storage } from '../io/storage'

export type Ctx = { storage: Storage; config: Config; configTrusted: boolean; plan: Plan; now: number }

const DAY_MS = 86_400_000

const progressionOn = (config: Config, plan: Plan): boolean =>
  config.progression ?? plan.goal === 'build-muscle'

function progressionDue(state: State, today: string, config: Config, plan: Plan): boolean {
  if (!progressionOn(config, plan)) return false
  if (state.lastProgressionDay === null) return true
  const days = Math.round((dayStart(today, 0) - dayStart(state.lastProgressionDay, 0)) / DAY_MS)
  return days >= 7
}

const hadActivity = (s: State): boolean =>
  s.usageLoggedDay === s.day || s.resolvedToday > 0 || s.water.count > 0

/**
 * Pure. Builds the state for a new day from the previous one. `summaryDueFor`
 * is set to the day rolled away if it had activity, else left as it was (so it
 * names the last active day, not literally "yesterday"); only onPrompt consumes it.
 * A progression step is recorded in `lastProgression`. `fetched` says whether `events` was read successfully: progression
 * is skipped (and lastProgressionDay left alone) when it was not.
 * Returns the state unchanged if it is already `today`.
 */
export function rollState(
  state: State, today: string, ctx: { config: Config; plan: Plan; events: HistoryEvent[]; fetched: boolean },
): { state: State } {
  if (state.day === today) return { state }
  const next: State = {
    ...emptyState(today),
    progress: { ...state.progress },
    lastDoneAt: { ...state.lastDoneAt },
    lastProgressionDay: state.lastProgressionDay,
    summaryOfferedFor: state.summaryOfferedFor,
    // An idle day (e.g. only a pane refresh wrote it) must not replace the active day still due.
    summaryDueFor: hadActivity(state) ? state.day : state.summaryDueFor,
    lastProgression: state.lastProgression,
    progressLevel: state.progressLevel,
  }
  if (ctx.fetched && progressionDue(state, today, ctx.config, ctx.plan)) {
    const updates = progressionUpdates(ctx.events, today, ctx.plan, state)
    // Filed under the day whose summary will report it: the summary still due, else the day rolled away.
    const day = next.summaryDueFor ?? state.day
    next.lastProgression = ctx.plan.exercises.filter((ex) => updates[ex.id] !== undefined)
      .map((ex) => ({ id: ex.id, from: amountFor(ex, ctx.plan.level, state), to: updates[ex.id]!, day }))
    Object.assign(next.progress, updates)
    next.lastProgressionDay = today
  }
  return { state: next }
}

/** Reads history (outside the CAS fn) only when a rollover with progression is likely. */
async function prefetchEvents(ctx: Ctx, today: string): Promise<{ events: HistoryEvent[]; fetched: boolean }> {
  try {
    const s = await ctx.storage.loadState(ctx.config)
    if (s.day === today || !progressionDue(s, today, ctx.config, ctx.plan)) return { events: [], fetched: true }
    // Strict: a history that could not be read must not count as "no sets shown".
    return { events: await ctx.storage.readHistory(shiftDay(today, -7), { strict: true }), fetched: true }
  } catch {
    return { events: [], fetched: false }
  }
}

/**
 * Progress is earned at one level: when config.level differs from the level it was earned at,
 * it resets (before any progression step, so that one starts from the new level's base).
 * A state from before progressLevel existed (null) adopts config.level and keeps its progress.
 */
function matchLevel(s: State, level: Level): State {
  if (s.progressLevel === level) return s
  return { ...s, progressLevel: level, progress: s.progressLevel === null ? s.progress : {} }
}

export type Step<T> = (s: State, log: (e: Omit<HistoryEvent, 't' | 'day'>) => void) => { state: State; value: T } | null

/**
 * One atomic state transition: roll the day if needed, apply `step`, write once,
 * then append history only if our write landed.
 */
export async function transact<T>(
  ctx: Ctx, fallback: T, step: Step<T>,
): Promise<T> {
  const today = dayKey(ctx.now, ctx.config.dayStartsAtHour)
  const { events, fetched } = await prefetchEvents(ctx, today)
  const out = await ctx.storage.mutateState(ctx.config, (cur) => {
    const leveled = ctx.configTrusted ? matchLevel(cur, ctx.config.level) : cur
    const rolled = rollState(leveled, today, { config: ctx.config, plan: ctx.plan, events, fetched })
    const log: HistoryEvent[] = []
    const r = step(rolled.state, (e) => log.push({ ...e, t: ctx.now, day: today }))
    if (r === null) {
      if (rolled.state === cur) return null
      return { state: rolled.state, result: { value: fallback, log: [] as HistoryEvent[] } }
    }
    return { state: r.state, result: { value: r.value, log } }
  })
  if (out === null) return fallback
  await ctx.storage.appendHistory(out.log)
  return out.value
}

export function makePending(
  ctx: Ctx, state: State, excludeGroups?: Group[],
): Pending | null {
  const pick = pickNext(ctx.plan, state, excludeGroups ? { excludeGroups } : undefined)
  if (pick === null) return null
  const [lo, hi] = UNIT_BOUNDS[pick.exercise.unit]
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
  return r
}
