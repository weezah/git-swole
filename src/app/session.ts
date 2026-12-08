import { atom, read, update } from 'claude-code'
import type { Config, Plan, State } from '../core/types'
import { createStorage } from '../io/storage'
import type { Storage } from '../io/storage'
import type { FsLike } from '../io/fs-like'
import { dayKey } from '../core/day'
import { capFor } from '../core/pacing'
import { streak } from '../core/stats'
import { rollover } from './actions'
import type { Ctx } from './actions'

export type Snapshot = {
  state: State
  plan: Plan
  config: Config
  streak: number
  notice: string | null
  view: 'today' | 'summary' | 'onboarding' | 'review'
}

export const snapshot = atom({ plugin: 'workout-breaks', key: 'snapshot' } as const, null, {
  shape: 'snapshot-1',
})

// The state scan wants the atom declared in the file that reads it, so the pane
// reads through this helper rather than importing the atom.
export function readSnapshot($: Dollar): Promise<Snapshot | null> {
  return read($, snapshot)
}

// The module environment has no reliable Date; the clock is async. The storage's
// synchronous clock reads the latest value fetched through nowOf.
type Dollar = Parameters<typeof read>[0] & {
  clock: { now(): Promise<number>; every(ms: number, fn: () => void): { cancel(): void } }
  env: { get(name: 'HOME'): Promise<string | undefined> }
  fs: FsLike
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

/** Loads fresh config/plan and builds a Ctx at `now`. */
async function ctxAt(st: Storage, now: number): Promise<{ ctx: Ctx; notice: string | null }> {
  lastNow = now
  const config = await st.loadConfig()
  const { plan, notice } = await st.loadPlan(config)
  return { ctx: { storage: st, config, plan, now }, notice }
}

/** Builds a Ctx with `now` fetched first. */
export async function makeCtx($: Dollar): Promise<{ ctx: Ctx; notice: string | null }> {
  const st = await getStorage($)
  return ctxAt(st, await nowOf($))
}

/** Rolls the day if needed and reads everything from storage. No `$` involved. */
export async function buildSnapshot(st: Storage, now: number, view: Snapshot['view'] = 'today'): Promise<Snapshot> {
  const { ctx, notice } = await ctxAt(st, now)
  await rollover(ctx)
  const { config, plan } = ctx
  const state = await st.loadState(config)
  const today = dayKey(now, config.dayStartsAtHour)
  const events = await st.readHistory(dayKey(now - 60 * 86_400_000, config.dayStartsAtHour))
  const run = streak(events, today, capFor(config, plan), config.streakThreshold)
  return { state, plan, config, streak: run, notice, view }
}

/** Reloads everything from storage into the snapshot atom. */
export async function refresh($: Dollar): Promise<void> {
  const st = await getStorage($)
  const now = await nowOf($)
  const prev = await read($, snapshot)
  const snap = await buildSnapshot(st, now, prev?.view ?? 'today')
  await update($, snapshot, () => snap)
}

/** Starts the 3 s cross-tab poll once per session; a changed state.json version triggers refresh. */
export async function startPolling($: Dollar): Promise<void> {
  if (timer !== null) return
  const st = await getStorage($)
  let seen = await st.stateVersion()
  timer = $.clock.every(3000, () => {
    void (async () => {
      const v = await st.stateVersion()
      if (v !== seen) {
        seen = v
        await refresh($)
      }
    })()
  })
}

/** Runs an action with a fresh Ctx, then refreshes. */
export async function act($: Dollar, fn: (ctx: Ctx) => Promise<unknown>): Promise<void> {
  const { ctx } = await makeCtx($)
  await fn(ctx)
  await refresh($)
}
