import { GROUPS } from './types'
import type {
  Config, Exercise, Goal, Group, Level, Limit, Pacing, Pending, Plan, ProgressionStep, State, Tag, Unit,
} from './types'
import { filterByLimits } from './plans'

const GOAL_LIST: readonly Goal[] = ['build-muscle', 'general-fitness', 'move-more']
const LEVEL_LIST: readonly Level[] = ['beginner', 'intermediate', 'advanced']
const LIMIT_LIST: readonly Limit[] = ['no-floor', 'no-equipment', 'no-jumping']
const TAG_LIST: readonly Tag[] = ['floor', 'equipment', 'jumping', 'standing', 'desk-friendly']
const UNIT_LIST: readonly Unit[] = ['reps', 'seconds']

export const REPS_MIN = 1, REPS_MAX = 50, SECS_MIN = 5, SECS_MAX = 120
/** The one definition of each unit's accepted amount range and its adjustment step. */
export const UNIT_BOUNDS: Readonly<Record<Unit, readonly [number, number]>> = {
  reps: [REPS_MIN, REPS_MAX], seconds: [SECS_MIN, SECS_MAX],
}
export const UNIT_STEP: Readonly<Record<Unit, number>> = { reps: 1, seconds: 5 }

type Rec = Record<string, unknown>

function isRec(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
function oneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v)
}
function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v)
}
function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}
function intIn(v: unknown, lo: number, hi: number): v is number {
  return isInt(v) && v >= lo && v <= hi
}
function describe(v: unknown): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'an array'
  if (typeof v === 'string') return JSON.stringify(v.length > 40 ? v.slice(0, 40) + '...' : v)
  if (typeof v === 'object') return 'an object'
  return String(v)
}

// ---------- plan ----------

export function validatePlan(
  input: unknown, limits: Limit[],
): { ok: true; plan: Plan } | { ok: false; errors: string[] } {
  if (!isRec(input)) {
    return { ok: false, errors: [`plan: expected an object, got ${describe(input)}`] }
  }
  const errors: string[] = []
  if (input.version !== 1) errors.push(`version: expected 1, got ${describe(input.version)}`)
  if (!oneOf(GOAL_LIST, input.goal)) errors.push(`goal: must be one of ${GOAL_LIST.join(', ')}, got ${describe(input.goal)}`)
  if (!oneOf(LEVEL_LIST, input.level)) errors.push(`level: must be one of ${LEVEL_LIST.join(', ')}, got ${describe(input.level)}`)
  if (input.source !== 'premade' && input.source !== 'custom') {
    errors.push(`source: must be 'premade' or 'custom', got ${describe(input.source)}`)
  }

  const exercises: Exercise[] = []
  const ids = new Set<string>()
  const raw = input.exercises
  if (!Array.isArray(raw)) {
    errors.push(`exercises: expected an array, got ${raw === undefined ? 'nothing (missing)' : describe(raw)}`)
  } else {
    if (raw.length === 0) errors.push('exercises: must not be empty')
    raw.forEach((item, i) => {
      const p = `exercises[${i}]`
      if (!isRec(item)) { errors.push(`${p}: expected an object, got ${describe(item)}`); return }
      let bad = false
      const fail = (msg: string): void => { errors.push(`${p}.${msg}`); bad = true }
      if (typeof item.id !== 'string' || item.id.trim() === '') fail('id: must be a non-empty string')
      else if (ids.has(item.id)) fail(`id: duplicate id ${JSON.stringify(item.id)}`)
      else ids.add(item.id)
      if (typeof item.name !== 'string' || item.name.trim() === '') fail('name: must be a non-empty string')
      if (typeof item.glyph !== 'string') fail('glyph: must be a string')
      if (!oneOf(GROUPS, item.group)) fail(`group: must be one of ${GROUPS.join(', ')}, got ${describe(item.group)}`)
      const unit = item.unit
      if (!oneOf(UNIT_LIST, unit)) fail(`unit: must be 'reps' or 'seconds', got ${describe(unit)}`)
      if (!Array.isArray(item.tags)) fail('tags: expected an array')
      else {
        item.tags.forEach((t, j) => {
          if (!oneOf(TAG_LIST, t)) fail(`tags[${j}]: must be one of ${TAG_LIST.join(', ')}, got ${describe(t)}`)
        })
      }
      if (!isRec(item.base)) fail('base: expected an object with beginner, intermediate, advanced')
      else {
        for (const lvl of LEVEL_LIST) {
          const v = item.base[lvl]
          if (!isInt(v)) { fail(`base.${lvl}: must be an integer, got ${describe(v)}`); continue }
          if (unit === 'reps') {
            if (v < REPS_MIN) fail(`base.${lvl}: ${v} reps is below ${REPS_MIN}`)
            else if (v > REPS_MAX) fail(`base.${lvl}: ${v} reps is above ${REPS_MAX}`)
          } else if (unit === 'seconds') {
            if (v < SECS_MIN) fail(`base.${lvl}: ${v} seconds is below ${SECS_MIN}`)
            else if (v > SECS_MAX) fail(`base.${lvl}: ${v} seconds is above ${SECS_MAX}`)
          }
        }
      }
      if (!bad) exercises.push(item as unknown as Exercise)
    })
  }

  const weights: Partial<Record<Group, number>> = {}
  if (!isRec(input.groupWeights)) {
    errors.push(`groupWeights: expected an object, got ${input.groupWeights === undefined ? 'nothing (missing)' : describe(input.groupWeights)}`)
  } else {
    for (const [k, v] of Object.entries(input.groupWeights)) {
      if (!oneOf(GROUPS, k)) errors.push(`groupWeights.${k}: unknown group (use ${GROUPS.join(', ')})`)
      else if (!isNum(v) || v < 0) errors.push(`groupWeights.${k}: must be a number >= 0, got ${describe(v)}`)
      else weights[k] = v
    }
  }

  if (!intIn(input.dailySets, 1, 50)) errors.push(`dailySets: must be an integer from 1 to 50, got ${describe(input.dailySets)}`)

  const covered = new Set<Group>()
  for (const e of exercises) if ((weights[e.group] ?? 0) > 0) covered.add(e.group)
  if (Array.isArray(raw) && isRec(input.groupWeights) && covered.size < 3) {
    errors.push(`exercises: must cover at least 3 muscle groups that have weight > 0, found ${covered.size}${covered.size ? ` (${[...covered].join(', ')})` : ''}`)
  }

  // limits: reuse filterByLimits so the tag mapping lives in one place
  if (Array.isArray(raw)) raw.forEach((item, i) => {
    if (!isRec(item) || !Array.isArray(item.tags)) return
    for (const t of item.tags) {
      if (!oneOf(TAG_LIST, t)) continue
      const probe: Exercise = { id: '', name: '', glyph: '', group: 'push', unit: 'reps',
        base: { beginner: 1, intermediate: 1, advanced: 1 }, tags: [t] }
      if (filterByLimits([probe], limits).length === 0) {
        const lim = limits.find((l) => filterByLimits([{ ...probe, tags: [t] }], [l]).length === 0)
        errors.push(`exercises[${i}].tags: '${t}' is not allowed under limit '${lim ?? 'limits'}'`)
      }
    }
  })

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, plan: input as unknown as Plan }
}

// ---------- config ----------

export function defaultConfig(): Config {
  return {
    version: 1, goal: 'general-fitness', level: 'beginner', limits: [], notes: '',
    pacing: { mode: 'time', minutes: 40 }, dailyCap: null, snoozeMinutes: 10,
    water: { intervalMinutes: 60, target: 8 }, streakThreshold: 0.5,
    progression: null, dayStartsAtHour: 4,
  }
}

/** Accepted range of each pacing mode's number (everyN / minutes / seconds). */
export const PACING_RANGES: Record<Pacing['mode'], readonly [number, number]> = {
  prompts: [1, 100], time: [5, 480], 'long-task': [10, 3600],
}

/** Accepted ranges of the other numbers onboarding asks for. */
export const CONFIG_RANGES = {
  dailyCap: [1, 50], waterInterval: [10, 480], waterTarget: [1, 30],
} as const satisfies Record<string, readonly [number, number]>

function validPacing(v: unknown): Pacing | null {
  if (!isRec(v)) return null
  const r = PACING_RANGES
  if (v.mode === 'prompts' && intIn(v.everyN, ...r.prompts)) return { mode: 'prompts', everyN: v.everyN }
  if (v.mode === 'time' && intIn(v.minutes, ...r.time)) return { mode: 'time', minutes: v.minutes }
  if (v.mode === 'long-task' && intIn(v.seconds, ...r['long-task'])) return { mode: 'long-task', seconds: v.seconds }
  return null
}

/** True only when goal, level and limits are each valid exactly as written (nothing was defaulted). */
export function configFieldsValid(input: unknown): boolean {
  if (!isRec(input)) return false
  return oneOf(GOAL_LIST, input.goal) && oneOf(LEVEL_LIST, input.level)
    && Array.isArray(input.limits) && input.limits.every((l) => oneOf(LIMIT_LIST, l))
}

export function validateConfig(input: unknown): Config {
  const d = defaultConfig()
  if (!isRec(input)) return d
  const water = isRec(input.water) && intIn(input.water.intervalMinutes, ...CONFIG_RANGES.waterInterval) && intIn(input.water.target, ...CONFIG_RANGES.waterTarget)
    ? { intervalMinutes: input.water.intervalMinutes, target: input.water.target }
    : d.water
  return {
    version: 1,
    goal: oneOf(GOAL_LIST, input.goal) ? input.goal : d.goal,
    level: oneOf(LEVEL_LIST, input.level) ? input.level : d.level,
    limits: Array.isArray(input.limits)
      ? [...new Set(input.limits.filter((l): l is Limit => oneOf(LIMIT_LIST, l)))]
      : d.limits,
    notes: typeof input.notes === 'string' && input.notes.length <= 1000 ? input.notes : d.notes,
    pacing: validPacing(input.pacing) ?? d.pacing,
    dailyCap: input.dailyCap === null || intIn(input.dailyCap, ...CONFIG_RANGES.dailyCap) ? input.dailyCap : d.dailyCap,
    snoozeMinutes: intIn(input.snoozeMinutes, 1, 120) ? input.snoozeMinutes : d.snoozeMinutes,
    water,
    streakThreshold: isNum(input.streakThreshold) && input.streakThreshold >= 0.1 && input.streakThreshold <= 1
      ? input.streakThreshold : d.streakThreshold,
    progression: input.progression === null || typeof input.progression === 'boolean' ? input.progression : d.progression,
    dayStartsAtHour: intIn(input.dayStartsAtHour, 0, 23) ? input.dayStartsAtHour : d.dayStartsAtHour,
  }
}

// ---------- state ----------

export function emptyState(day: string): State {
  return {
    version: 1, day, pending: null, lastResolvedAt: null, promptsSinceLast: 0,
    resolvedToday: 0, doneByGroup: {}, lastGroup: null, lastDoneAt: {}, progress: {},
    lastProgressionDay: null, water: { count: 0, lastAt: null, remindedAt: null },
    pausedDay: null, summaryOfferedFor: null, summaryDueFor: null, usageLoggedDay: null,
    lastProgression: [], progressLevel: null,
  }
}

const nullOr = <T>(v: unknown, ok: (x: unknown) => x is T): v is T | null => v === null || ok(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isCount = (v: unknown): v is number => isNum(v) && v >= 0

function numMap(v: unknown, keyOk: (k: string) => boolean): boolean {
  return isRec(v) && Object.entries(v).every(([k, n]) => keyOk(k) && isNum(n))
}

function validPending(v: unknown): v is Pending {
  return isRec(v) && isStr(v.exerciseId) && oneOf(GROUPS, v.group) && isNum(v.amount)
    && oneOf(UNIT_LIST, v.unit) && isNum(v.shownAt) && nullOr(v.snoozedUntil, isNum)
}

function validSteps(v: unknown): v is ProgressionStep[] {
  return Array.isArray(v) && v.every((x) => isRec(x) && isStr(x.id) && isNum(x.from) && isNum(x.to) && isStr(x.day))
}

/** Fields added after the first release: missing or invalid -> default, never a reset of the rest. */
function laterFields(input: Rec): Pick<State, 'summaryDueFor' | 'lastProgression' | 'progressLevel'> {
  return {
    summaryDueFor: isStr(input.summaryDueFor) ? input.summaryDueFor : null,
    lastProgression: validSteps(input.lastProgression) ? input.lastProgression : [],
    progressLevel: oneOf(LEVEL_LIST, input.progressLevel) ? input.progressLevel : null,
  }
}

/**
 * When the state as a whole is invalid the day's counters reset, but what was earned over
 * weeks (progress and its bookkeeping) is kept field by field if each is valid.
 */
function salvage(input: Rec, day: string): State {
  const s = emptyState(day)
  if (numMap(input.progress, () => true)) s.progress = input.progress as Record<string, number>
  if (numMap(input.lastDoneAt, () => true)) s.lastDoneAt = input.lastDoneAt as Record<string, number>
  if (isStr(input.lastProgressionDay)) s.lastProgressionDay = input.lastProgressionDay
  const later = laterFields(input)
  s.progressLevel = later.progressLevel
  s.lastProgression = later.lastProgression
  return s
}

export function parseState(input: unknown, day: string): State {
  if (!isRec(input)) return emptyState(day)
  const w = input.water
  const ok = input.version === 1 && isStr(input.day)
    && (input.pending === null || validPending(input.pending))
    && nullOr(input.lastResolvedAt, isNum)
    && isCount(input.promptsSinceLast) && isCount(input.resolvedToday)
    && numMap(input.doneByGroup, (k) => oneOf(GROUPS, k))
    && nullOr(input.lastGroup, (x): x is Group => oneOf(GROUPS, x))
    && numMap(input.lastDoneAt, () => true) && numMap(input.progress, () => true)
    && nullOr(input.lastProgressionDay, isStr)
    && isRec(w) && isCount(w.count) && nullOr(w.lastAt, isNum) && nullOr(w.remindedAt, isNum)
    && nullOr(input.pausedDay, isStr) && nullOr(input.summaryOfferedFor, isStr) && (input.summaryDueFor === undefined || nullOr(input.summaryDueFor, isStr)) && nullOr(input.usageLoggedDay, isStr)
  return ok ? ({ ...input, ...laterFields(input) } as unknown as State) : salvage(input, day)
}
