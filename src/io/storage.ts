import type { Config, HistoryEvent, Plan, State } from '../core/types'
import type { FsLike } from './fs-like'
import { dayKey } from '../core/day'
import { premadePlan } from '../core/plans'
import { emptyState, parseState, validateConfig, configFieldsValid, validatePlan, defaultConfig } from '../core/validate'

export type Storage = {
  dir: string
  /** `trusted`: config.json was read and its goal, level and limits were valid as written. `broken`: the file exists but is not trusted. */
  loadConfig(): Promise<{ config: Config; trusted: boolean; broken: boolean }>
  saveConfig(c: Config): Promise<void>
  /** Untrusted config: the plan on disk is used as-is (no premade rebuild, no limits notice). */
  loadPlan(config: Config, trusted: boolean): Promise<{ plan: Plan; notice: string | null }>
  savePlan(p: Plan): Promise<void>
  loadState(config: Config): Promise<State>
  mutateState<T>(config: Config, fn: (s: State) => { state: State; result: T } | null): Promise<T | null>
  appendHistory(events: HistoryEvent[]): Promise<void>
  /** Lenient by default (any failure reads as no history). `strict`: only a missing file is empty; other failures throw. */
  readHistory(sinceDay?: string, opts?: { strict?: boolean }): Promise<HistoryEvent[]>
  stateVersion(): Promise<number>
  isFirstRun(): Promise<boolean>
}

const MAX_ATTEMPTS = 5
const PLAN_NOTICE = 'plan.json is invalid, bro — using the premade plan (fix ~/.claude-workout/plan.json)'
const CUSTOM_LIMITS_NOTICE = "Your custom plan doesn't fit your limits, bro — run /swole setup"

const sameIds = (a: Plan, b: Plan): boolean => {
  const ids = new Set(a.exercises.map((e) => e.id))
  return ids.size === b.exercises.length && b.exercises.every((e) => ids.has(e.id))
}

function isMissing(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false
  const code = (e as { code?: unknown }).code
  const msg = (e as { message?: unknown }).message
  return code === 'ENOENT' || (typeof msg === 'string' && /ENOENT/.test(msg))
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try { return { ok: true, value: JSON.parse(text) } } catch { return { ok: false } }
}

function isEvent(v: unknown): v is HistoryEvent {
  if (typeof v !== 'object' || v === null) return false
  const e = v as Record<string, unknown>
  return typeof e.t === 'number' && typeof e.day === 'string' && typeof e.action === 'string'
}

const HISTORY_RE = /^history-(\d{4}-\d{2})\.jsonl$/
const monthOf = (day: string) => day.slice(0, 7)
const historyName = (month: string) => `history-${month}.jsonl`

export function createStorage(fs: FsLike, home: string, clock: { now(): number }): Storage {
  const dir = `${home}/.claude-workout`
  const path = (name: string) => `${dir}/${name}`

  // Lenient read for loads: any failure falls back to defaults.
  async function readOrNull(p: string): Promise<string | null> {
    try { return await fs.read(p) } catch { return null }
  }

  // Strict read for CAS: only a missing file is null; any other failure propagates
  // so we never overwrite a file we could not read.
  async function readStrict(p: string): Promise<string | null> {
    try { return await fs.read(p) } catch (e) {
      if (isMissing(e)) return null
      throw e
    }
  }

  // version 0 = absent. A present file whose stat has no version cannot be conditioned on.
  async function versionOf(p: string): Promise<number> {
    try {
      const { version } = await fs.stat(p)
      if (version === undefined) throw new Error(`${p}: no version available for compare-and-set`)
      return version
    } catch (e) {
      if (isMissing(e)) return 0
      throw e
    }
  }

  // stat -> read -> compute -> conditional write; retried on a miss or ELOCKED.
  async function cas<T>(
    name: string, label: string,
    compute: (text: string | null) => { text: string; result: T } | null,
  ): Promise<T | null> {
    const p = path(name)
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const version = await versionOf(p)
      const text = version === 0 ? null : await readStrict(p)
      const out = compute(text)
      if (out === null) return null
      try {
        const r = await fs.write(p, out.text, { ifVersion: version })
        if (r.isSet) return out.result
      } catch (e) {
        const code = (e as { code?: unknown } | null)?.code
        const msg = (e as { message?: unknown } | null)?.message
        if (!(code === 'ELOCKED' || (typeof msg === 'string' && /ELOCKED/.test(msg)))) throw e
      }
    }
    throw new Error(`${label}: too many concurrent writers`)
  }

  const today = (config: Config) => dayKey(clock.now(), config.dayStartsAtHour)

  async function loadState(config: Config): Promise<State> {
    const text = await readOrNull(path('state.json'))
    const day = today(config)
    if (text === null) return emptyState(day)
    const j = parseJson(text)
    return parseState(j.ok ? j.value : undefined, day)
  }

  return {
    dir,
    async loadConfig() {
      const text = await readOrNull(path('config.json'))
      if (text === null) {
        // Missing file = first run. A file that exists but could not be read is broken.
        const exists = await fs.exists(path('config.json')).catch(() => true)
        return { config: defaultConfig(), trusted: false, broken: exists }
      }
      const j = parseJson(text)
      if (!j.ok) return { config: defaultConfig(), trusted: false, broken: true }
      const trusted = configFieldsValid(j.value)
      return { config: validateConfig(j.value), trusted, broken: !trusted }
    },
    async saveConfig(c) { await fs.write(path('config.json'), JSON.stringify(c, null, 2)) },
    /**
     * config.json is the authority for goal, level and limits:
     * - a premade plan that no longer matches them is rebuilt and saved;
     * - a custom plan is kept, its amounts use config.level (the file's level is ignored at
     *   runtime), and if it breaks config.limits it is still used, with a notice.
     */
    async loadPlan(config, trusted) {
      const premade = () => premadePlan(config.goal, config.level, config.limits)
      const text = await readOrNull(path('plan.json'))
      if (text === null) return { plan: premade(), notice: null }
      const j = parseJson(text)
      // Shape and bounds first; limits are judged below, per source.
      const v = j.ok ? validatePlan(j.value, []) : null
      if (v === null || !v.ok) return { plan: premade(), notice: PLAN_NOTICE }
      const plan = v.plan
      if (plan.source === 'premade') {
        if (!trusted) return { plan, notice: null }
        // A premade plan has no limits field: its exercise list is what the limits produced.
        const fresh = premade()
        if (plan.goal === config.goal && plan.level === config.level && sameIds(plan, fresh)) {
          return { plan, notice: null }
        }
        // CAS against what we read: a concurrent save (e.g. a custom plan from another tab) wins.
        try { await cas<void>('plan.json', 'plan.json', (cur) => (cur === text ? { text: JSON.stringify(fresh, null, 2), result: undefined } : null)) } catch { /* used anyway; retried next load */ }
        return { plan: fresh, notice: null }
      }
      if (!trusted) return { plan, notice: null } // keeps its own level: config.level is a default here
      const fits = validatePlan(plan, config.limits).ok
      return { plan: { ...plan, level: config.level }, notice: fits ? null : CUSTOM_LIMITS_NOTICE }
    },
    async savePlan(p) { await fs.write(path('plan.json'), JSON.stringify(p, null, 2)) },
    loadState,
    async mutateState<T>(config: Config, fn: (s: State) => { state: State; result: T } | null) {
      return cas<T>('state.json', 'state.json', (text) => {
        const day = today(config)
        let current: State
        if (text === null) current = emptyState(day)
        else {
          const j = parseJson(text)
          current = parseState(j.ok ? j.value : undefined, day)
        }
        const out = fn(current)
        return out === null ? null : { text: JSON.stringify(out.state, null, 2), result: out.result }
      })
    },
    async appendHistory(events) {
      if (events.length === 0) return
      const byMonth = new Map<string, string>()
      for (const e of events) {
        const m = monthOf(e.day)
        byMonth.set(m, (byMonth.get(m) ?? '') + JSON.stringify(e) + '\n')
      }
      for (const [m, add] of byMonth) {
        const name = historyName(m)
        await cas<void>(name, name, (text) => ({
          text: (text ?? '') + (text !== null && text !== '' && !text.endsWith('\n') ? '\n' : '') + add,
          result: undefined,
        }))
      }
    },
    async readHistory(sinceDay, opts) {
      const strict = opts?.strict === true
      // Lenient: any failure is "nothing there". Strict: only a missing file/dir is.
      const tolerate = (e: unknown): void => { if (strict && !isMissing(e)) throw e }
      let names: string[]
      try { names = (await fs.list(dir)).map((f) => f.name) } catch (e) { tolerate(e); names = [] }
      const since = sinceDay === undefined ? undefined : monthOf(sinceDay)
      const months = names
        .map((n) => HISTORY_RE.exec(n)?.[1])
        .filter((m): m is string => m !== undefined && (since === undefined || m >= since))
        .sort()
      const out: HistoryEvent[] = []
      for (const m of months) {
        let text: string
        try { text = await fs.read(path(historyName(m))) } catch (e) { tolerate(e); continue }
        for (const line of text.split('\n')) {
          if (line.trim() === '') continue
          const j = parseJson(line)
          if (!j.ok || !isEvent(j.value)) continue
          if (sinceDay !== undefined && j.value.day < sinceDay) continue
          out.push(j.value)
        }
      }
      return out
    },
    stateVersion: () => versionOf(path('state.json')),
    async isFirstRun() { return !(await fs.exists(path('config.json'))) },
  }
}
