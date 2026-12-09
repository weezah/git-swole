import type { Pending } from '../core/types'
import { markWaterReminded, onPrompt, trySurface } from './actions'
import type { Ctx } from './actions'
import { makeCtx, noteSetToast, reportError, safeRefresh, setView } from './session'

// `$` is only passed to function declarations (see the Task 8 notes); its shape comes from session.ts's usage.
type Dollar = Parameters<typeof makeCtx>[0] & {
  ui: {
    toast(text: string, options?: { key?: string; place?: 'bar' }): void
    panes(): Promise<readonly { id: string; isPlaced: boolean; isShown: boolean }[]>
  }
  clock: { after(ms: number, fn: () => void): { cancel(): void } }
}

const PANE = 'workout'
let timer: { cancel(): void } | null = null
let generation = 0

/** Toasts for a freshly surfaced set when the git-swole pane is not on screen in this tab. */
async function toastSet($: Dollar, ctx: Ctx, p: Pending): Promise<void> {
  const pane = (await $.ui.panes()).find((x) => x.id === PANE)
  if (pane !== undefined && pane.isPlaced && pane.isShown) return
  const name = ctx.plan.exercises.find((x) => x.id === p.exerciseId)?.name ?? p.exerciseId
  const amount = `${p.amount}${p.unit === 'seconds' ? ' s' : ''}`
  $.ui.toast(`${amount} ${name}, bro. The gains won't make themselves — /swole show to open the git-swole pane, or /swole done`, { place: 'bar', key: 'workout-set' })
  noteSetToast(p)
}

/** Cancels the long-task timer (turn.complete, or a new turn replacing it). */
export function cancelLongTask(): void {
  generation++
  timer?.cancel()
  timer = null
}

/** Starts the one-shot long-task surface timer; returns its canceller. Only call in long-task mode. */
export function startLongTaskTimer($: Dollar, seconds: number): () => void {
  timer?.cancel()
  const mine = $.clock.after(seconds * 1000, () => {
    void (async () => {
      try {
        const { ctx } = await makeCtx($)
        const p = await trySurface(ctx, 'long-task')
        if (p !== null) await toastSet($, ctx, p)
        await safeRefresh($)
      } catch (err) {
        await reportError($, err)
      }
    })()
  })
  timer = mine
  return () => mine.cancel()
}

/**
 * The workout side of prompt.submit. Never throws; failures become the snapshot notice.
 * Callers must not await it before next(e).
 */
export async function handlePrompt($: Dollar): Promise<void> {
  const turn = ++generation
  timer?.cancel()
  timer = null
  try {
    const { ctx } = await makeCtx($)
    const r = await onPrompt(ctx)
    if (r.offerSummaryFor !== null) {
      await safeRefresh($)
      await setView($, 'summary', r.offerSummaryFor)
    }
    if (r.surfaced !== null) {
      try { await toastSet($, ctx, r.surfaced) } catch { /* a failed toast must not skip the rest */ }
    }
    if (r.waterDue && (await markWaterReminded(ctx))) {
      try { $.ui.toast('💧 Hydrate or diedrate, bro', { place: 'bar', key: 'workout-water' }) } catch { /* ignore */ }
    }
    // Long-task mode only; skipped if the turn already finished while we worked.
    if (ctx.config.pacing.mode === 'long-task' && turn === generation) {
      startLongTaskTimer($, ctx.config.pacing.seconds)
    }
    await safeRefresh($)
  } catch (err) {
    await reportError($, err)
  }
}
