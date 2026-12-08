import { isWaterDue } from '../core/pacing'
import type { Pending, State } from '../core/types'
import { surfaceStep, transact, trySurface } from './surface'
import type { Ctx } from './surface'

export { trySurface, rollState } from './surface'
export type { Ctx } from './surface'

/** The pending set if it is `exerciseId` (snoozed or not): done and skip work on a snoozed set too. */
const matching = (s: State, exerciseId: string): Pending | null => {
  const p = s.pending
  return p === null || p.exerciseId !== exerciseId ? null : p
}

/** The pending set if it is `exerciseId` and not snoozed right now (what snooze needs). */
const unsnoozed = (s: State, exerciseId: string, now: number): Pending | null => {
  const p = matching(s, exerciseId)
  return p !== null && (p.snoozedUntil === null || p.snoozedUntil <= now) ? p : null
}

/** Roll the day if needed (no other change). */
export async function rollover(ctx: Ctx): Promise<void> {
  await transact<null>(ctx, null, () => null)
}

export async function done(ctx: Ctx, exerciseId: string): Promise<boolean> {
  const { now } = ctx
  return (await transact(ctx, false, (s, log) => {
    const p = matching(s, exerciseId)
    if (p === null) return null
    log({ action: 'done', exerciseId, group: p.group, amount: p.amount, unit: p.unit })
    return {
      value: true,
      state: {
        ...s,
        doneByGroup: { ...s.doneByGroup, [p.group]: (s.doneByGroup[p.group] ?? 0) + 1 },
        resolvedToday: s.resolvedToday + 1,
        lastGroup: p.group,
        lastDoneAt: { ...s.lastDoneAt, [exerciseId]: now },
        lastResolvedAt: now,
        promptsSinceLast: 0,
        pending: null,
      },
    }
  }))
}

export async function skip(ctx: Ctx, exerciseId: string): Promise<boolean> {
  const { now } = ctx
  return (await transact(ctx, false, (s, log) => {
    const p = matching(s, exerciseId)
    if (p === null) return null
    log({ action: 'skip', exerciseId, group: p.group, amount: p.amount, unit: p.unit })
    // Due-ness is judged against the pacing clock as it stood BEFORE this skip
    // (resetting it first would make a replacement impossible); the cap counts the skip.
    const probe: State = { ...s, resolvedToday: s.resolvedToday + 1, pending: null }
    const next = surfaceStep(ctx, probe, 'prompt', log, [p.group])
    const after: State = { ...(next?.state ?? probe), lastResolvedAt: now, promptsSinceLast: 0 }
    return { value: true, state: after }
  }))
}

export async function snooze(ctx: Ctx, exerciseId: string): Promise<boolean> {
  const { now, config } = ctx
  return (await transact(ctx, false, (s, log) => {
    const p = unsnoozed(s, exerciseId, now)
    if (p === null) return null
    log({ action: 'snooze', exerciseId, group: p.group, amount: p.amount, unit: p.unit })
    return { value: true, state: { ...s, pending: { ...p, snoozedUntil: now + config.snoozeMinutes * 60_000 } } }
  }))
}

export async function drinkWater(ctx: Ctx): Promise<boolean> {
  const { now } = ctx
  return (await transact(ctx, false, (s, log) => {
    log({ action: 'water' })
    return { value: true, state: { ...s, water: { ...s.water, count: s.water.count + 1, lastAt: now } } }
  }))
}

/** True only if this call's write set water.remindedAt (so only one tab toasts). */
export async function markWaterReminded(ctx: Ctx): Promise<boolean> {
  const { now, config } = ctx
  return transact(ctx, false, (s) => {
    if (!isWaterDue(config, s, now)) return null
    return { value: true, state: { ...s, water: { ...s.water, remindedAt: now } } }
  })
}

export async function pause(ctx: Ctx): Promise<boolean> {
  return (await transact(ctx, false, (s, log) => {
    if (s.pausedDay === s.day) return null
    log({ action: 'pause' })
    return { value: true, state: { ...s, pausedDay: s.day } }
  }))
}

export async function resume(ctx: Ctx): Promise<boolean> {
  return (await transact(ctx, false, (s) => {
    if (s.pausedDay === null) return null
    return { value: true, state: { ...s, pausedDay: null } }
  }))
}

export async function onPrompt(
  ctx: Ctx,
): Promise<{ surfaced: Pending | null; waterDue: boolean; offerSummaryFor: string | null }> {
  return transact<{ surfaced: Pending | null; waterDue: boolean; offerSummaryFor: string | null }>(
    ctx, { surfaced: null, waterDue: false, offerSummaryFor: null },
    (s, log) => {
      let st: State = { ...s, promptsSinceLast: s.promptsSinceLast + 1 }
      let offerSummaryFor: string | null = null
      if (st.summaryDueFor !== null) {
        if (st.summaryDueFor !== st.summaryOfferedFor) {
          offerSummaryFor = st.summaryDueFor
          st = { ...st, summaryOfferedFor: st.summaryDueFor }
        }
        st = { ...st, summaryDueFor: null }
      }
      if (st.usageLoggedDay !== st.day) {
        st = { ...st, usageLoggedDay: st.day }
        log({ action: 'usage' })
      }
      const out = surfaceStep(ctx, st, 'prompt', log)
      if (out !== null) st = out.state
      return { state: st, value: { surfaced: out?.pending ?? null, waterDue: isWaterDue(ctx.config, st, ctx.now), offerSummaryFor } }
    },
  )
}
