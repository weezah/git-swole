import { atom, read, update } from 'claude-code'
import type { Config, Pending, Plan, State } from '../core/types'
import { createStorage } from '../io/storage'
import type { Storage } from '../io/storage'
import type { FsLike } from '../io/fs-like'
import type { WorkoutSnapshot } from 'claude-code'
import { dayKey } from '../core/day'
import { defaultConfig, emptyState } from '../core/validate'
import { premadePlan } from '../core/plans'
import { capFor } from '../core/pacing'
import { shiftDay, streak } from '../core/stats'
import { dayReport, reportSince } from '../ui/text'
import { rollover } from './actions'
import type { Ctx } from './actions'

export type Snapshot = {
  state: State
  plan: Plan
  config: Config
  streak: number
  notice: string | null
  view: 'today' | 'summary' | 'onboarding' | 'review'
  summaryDay: string | null
}

export const snapshot = atom({ plugin: 'git-swole', key: 'snapshot' } as const, null, {
  shape: 'snapshot-3',
})

// The state scan wants the atom declared in the file that reads it, so the pane
// reads through this helper rather than importing the atom.
export function readSnapshot($: Dollar): Promise<Snapshot | null> {
  return read($, snapshot)
}

// The module environment has no reliable Date; the clock is async. The storage's
// synchronous clock reads the latest value fetched through nowOf.
export type Dollar = Parameters<typeof read>[0] & {
  clock: { now(): Promise<number>; every(ms: number, fn: () => void): { cancel(): void } }
  env: { get(name: 'HOME'): Promise<string | undefined> }
  fs: FsLike
  ui: { toast(text: string | undefined, options?: { key?: string; place?: 'bar' }): void }
}

let lastNow = 0
let storage: Storage | null = null
let timer: { cancel(): void } | null = null

export async function nowOf($: Pick<Dollar, 'clock'>): Promise<number> {
  lastNow = await $.clock.now()
  return lastNow
}

export async function getStorage($: Dollar): Promise<Storage> {
  if (storage !== null) return storage
  const home = (await $.env.get('HOME')) ?? ''
  // `$.fs` may not be passed as a value: every call is spelled out.
  const fs: FsLike = {
    read: (p) => $.fs.read(p),
    write: ((p: string, d: string, o?: { ifVersion: number }) =>
      o === undefined ? $.fs.write(p, d) : $.fs.write(p, d, o)) as FsLike['write'],
    stat: (p) => $.fs.stat(p),
    exists: (p) => $.fs.exists(p),
    list: (p) => $.fs.list(p),
  }
  storage = createStorage(fs, home, { now: () => lastNow })
  return storage
}

export const CONFIG_NOTICE = 'config.json has a problem, bro — using default gains until it\'s fixed (~/.claude-workout/config.json)'

/** Loads fresh config/plan and builds a Ctx at `now`. */
async function ctxAt(st: Storage, now: number): Promise<{ ctx: Ctx; notice: string | null }> {
  lastNow = now
  const { config, trusted, broken } = await st.loadConfig()
  const { plan, notice } = await st.loadPlan(config, trusted)
  return { ctx: { storage: st, config, configTrusted: trusted, plan, now }, notice: broken ? CONFIG_NOTICE : notice }
}

/** Builds a Ctx with `now` fetched first. */
export async function makeCtx($: Dollar): Promise<{ ctx: Ctx; notice: string | null }> {
  const st = await getStorage($)
  return ctxAt(st, await nowOf($))
}

/** Rolls the day if needed and reads everything from storage. No `$` involved. */
export async function buildSnapshot(st: Storage, now: number, view: Snapshot['view'] = 'today', summaryDay: string | null = null): Promise<Snapshot> {
  const { ctx, notice } = await ctxAt(st, now)
  await rollover(ctx)
  const { config, plan } = ctx
  const state = await st.loadState(config)
  const today = dayKey(now, config.dayStartsAtHour)
  // Lenient: a history read failure must not blank the pane; the streak just reads 0.
  const events = await st.readHistory(shiftDay(today, -60))
  const run = streak(events, today, capFor(config, plan), config.streakThreshold)
  return { state, plan, config, streak: run, notice, view, summaryDay }
}

// The set the bar toast (key 'workout-set') was shown for in this tab, if it is still up.
const SET_TOAST = 'workout-set'
let toastedSet: string | null = null
const setId = (p: Pending): string => `${p.exerciseId}@${p.shownAt}`

/** Records that the set toast now shows `p`, so refresh can take it down once `p` is gone. */
export function noteSetToast(p: Pending): void {
  toastedSet = setId(p)
}

/** Removes the set toast when the set it showed is no longer pending. Never throws. */
function clearStaleSetToast($: Dollar, pending: Pending | null): void {
  if (toastedSet === null || (pending !== null && setId(pending) === toastedSet)) return
  toastedSet = null
  try { $.ui.toast(undefined, { place: 'bar', key: SET_TOAST }) } catch { /* nothing to clear */ }
}

/** Reloads everything from storage into the snapshot atom. */
export async function refresh($: Dollar): Promise<void> {
  const st = await getStorage($)
  const now = await nowOf($)
  const snap = await buildSnapshot(st, now)
  // view/summaryDay come from the atom as it is when we write, so a concurrent setView is not reverted.
  await update($, snapshot, (cur) => ({ ...snap, view: cur?.view ?? 'today', summaryDay: cur?.summaryDay ?? null }))
  clearStaleSetToast($, snap.state.pending)
}

export const failure = (err: unknown): string =>
  `git-swole dropped the bar: couldn't read ~/.claude-workout (${err instanceof Error ? err.message : String(err)})`

/** Puts an error notice into the snapshot (a fallback one when nothing was ever loaded). Never throws. */
export async function reportError($: Dollar, err: unknown): Promise<void> {
  try {
    const notice = failure(err)
    const now = await nowOf($)
    await update($, snapshot, (prev) => {
      if (prev !== null) return { ...prev, notice }
      const config = defaultConfig()
      return {
        state: emptyState(dayKey(now, config.dayStartsAtHour)),
        plan: premadePlan(config.goal, config.level, config.limits),
        config, streak: 0, notice, view: 'today' as const, summaryDay: null,
      }
    })
  } catch { /* nothing left to report to */ }
}

/** refresh() that reports instead of throwing. Returns whether it succeeded. */
export async function safeRefresh($: Dollar): Promise<boolean> {
  try {
    await refresh($)
    return true
  } catch (err) {
    await reportError($, err)
    return false
  }
}

let seen: number | null = null
let seenMinute: number | null = null
let pollFailed = false
const minuteOf = (now: number): number => Math.floor(now / 60_000)

/**
 * Starts the 3 s cross-tab poll once per session. A changed state.json version triggers a
 * refresh, and so does a new minute: "next in N min", an expired snooze and the 04:00 day
 * rollover all change with time alone (refresh rolls the day under CAS).
 */
export async function startPolling($: Dollar): Promise<void> {
  if (timer !== null) return
  try {
    const st = await getStorage($)
    seen = await st.stateVersion()
    seenMinute = minuteOf(await nowOf($))
  } catch (err) {
    pollFailed = true
    await reportError($, err)
  }
  timer = $.clock.every(3000, () => {
    void (async () => {
      try {
        const st = await getStorage($)
        const v = await st.stateVersion()
        const minute = minuteOf(await nowOf($))
        if (v !== seen || minute !== seenMinute || pollFailed) {
          if (await safeRefresh($)) { seen = v; seenMinute = minute; pollFailed = false }
          else pollFailed = true
        }
      } catch (err) {
        pollFailed = true
        await reportError($, err)
      }
    })()
  })
}

/** Runs an action with a fresh Ctx, then refreshes. Never throws; errors become the snapshot's notice. */
export async function act($: Dollar, fn: (ctx: Ctx) => Promise<unknown>): Promise<void> {
  try {
    const { ctx } = await makeCtx($)
    await fn(ctx)
  } catch (err) {
    await reportError($, err)
    return
  }
  if (await safeRefresh($)) {
    // Our own write is already drawn: don't let the poll refresh a second time.
    try { seen = await (await getStorage($)).stateVersion() } catch { /* poll will retry */ }
  }
}

/** The session.start work, kept off the hook's critical path. Never throws. */
export async function startSession($: Dollar): Promise<void> {
  await safeRefresh($)
  await startPolling($)
}

// Compile-time guard: the atom's value type (src) and the contract's (types/index.d.ts) must be identical.
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const snapshotTypesMatch: Equal<Snapshot | null, WorkoutSnapshot> = true

/** Switches the pane's view (and which day the summary view shows). Never throws. */
export async function setView($: Dollar, view: Snapshot['view'], summaryDay: string | null = null): Promise<void> {
  try {
    await update($, snapshot, (prev) => (prev === null ? prev : { ...prev, view, summaryDay }))
  } catch (err) {
    await reportError($, err)
  }
}

/** Markdown for the summary view's day, from history. Falls back to a short line on failure. */
export async function loadSummaryMarkdown($: Dollar, snap: Snapshot): Promise<string> {
  const day = snap.summaryDay
  if (day === null) return ''
  try {
    const st = await getStorage($)
    const events = await st.readHistory(reportSince(day), { strict: true })
    const today = dayKey(await nowOf($), snap.config.dayStartsAtHour)
    return dayReport(events, day, today, snap.streak, snap)
  } catch (err) {
    return failure(err)
  }
}
