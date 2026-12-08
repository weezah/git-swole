// Onboarding (`/swole setup`, first run) and the review of a designed plan.
// The form, the draft plan and the flags live in a session atom, never on disk;
// config.json / plan.json are written only when the person commits a choice.
import { atom, read, update } from 'claude-code'
import type { WorkoutOnboarding } from 'claude-code'
import type { Config, Goal, Group, Level, Limit, Pacing, Plan } from '../core/types'
import { premadePlan } from '../core/plans'
import { CONFIG_RANGES, PACING_RANGES, UNIT_BOUNDS, UNIT_STEP, validateConfig, validatePlan } from '../core/validate'
import { MAX_WEIGHT, designYourOwn, sanitizePlan, validateCustomPlan } from './design'
import type { ModelDollar } from './design'
import { getStorage, nowOf, readSnapshot, reportError, safeRefresh, setView } from './session'
import type { Dollar, Snapshot } from './session'

export type PacingMode = Pacing['mode']
export type NumberField = 'dailyCap' | 'waterInterval' | 'waterTarget'
export type Form = {
  goal: Goal
  level: Level
  limits: Limit[]
  notes: string
  pacingMode: PacingMode
  pacingValue: number
  pacingText: string
  pacingHint: string | null
  dailyCap: number | null
  waterInterval: number
  waterTarget: number
  numberTexts: Record<NumberField, string>
  numberHints: Partial<Record<NumberField, string>>
  planChoice: 'premade' | 'custom' | 'keep'
  working: boolean
  draft: Plan | null
  fellBack: boolean
  errors: string[]
  confirmGoal: boolean
}

export const onboarding = atom({ plugin: 'git-swole', key: 'onboarding' } as const, null, {
  shape: 'onboarding-2',
})

export const FELL_BACK = "Claude fumbled the program — using the premade plan instead"
export const PACING_DEFAULTS: Record<PacingMode, number> = { prompts: 5, time: 40, 'long-task': 120 }
const MAX_NOTES = 1000

const pacingNumber = (p: Pacing): number => (p.mode === 'prompts' ? p.everyN : p.mode === 'time' ? p.minutes : p.seconds)
const pacingOf = (mode: PacingMode, n: number): Pacing =>
  mode === 'prompts' ? { mode, everyN: n } : mode === 'time' ? { mode, minutes: n } : { mode, seconds: n }

/** The form's starting values: the current config (defaults on first run). */
export function formFrom(snap: Snapshot | null): Form {
  const c = snap?.config ?? validateConfig({})
  const n = pacingNumber(c.pacing)
  return {
    goal: c.goal, level: c.level, limits: [...c.limits], notes: c.notes,
    pacingMode: c.pacing.mode, pacingValue: n, pacingText: String(n), pacingHint: null,
    dailyCap: c.dailyCap, waterInterval: c.water.intervalMinutes, waterTarget: c.water.target,
    numberTexts: { dailyCap: c.dailyCap === null ? '' : String(c.dailyCap), waterInterval: String(c.water.intervalMinutes), waterTarget: String(c.water.target) },
    numberHints: {},
    planChoice: snap?.plan.source === 'custom' ? 'keep' : 'premade',
    working: false, draft: null, fellBack: false, errors: [], confirmGoal: false,
  }
}

/** The config the form describes, over `base` (everything the form doesn't ask stays). */
export function configFrom(f: Form, base: Config): Config {
  return validateConfig({
    ...base, goal: f.goal, level: f.level, limits: f.limits, notes: f.notes, pacing: pacingOf(f.pacingMode, f.pacingValue),
    dailyCap: f.dailyCap, water: { intervalMinutes: f.waterInterval, target: f.waterTarget },
  })
}

/** Parses the pacing number with validateConfig's ranges; invalid keeps the current value and hints. */
export function parsePacing(f: Form, text: string): Pick<Form, 'pacingValue' | 'pacingText' | 'pacingHint'> {
  const [lo, hi] = PACING_RANGES[f.pacingMode]
  const n = /^\s*\d+\s*$/.test(text) ? Number(text) : NaN
  if (Number.isInteger(n) && n >= lo && n <= hi) return { pacingValue: n, pacingText: text, pacingHint: null }
  return { pacingValue: f.pacingValue, pacingText: text, pacingHint: `Enter a whole number from ${lo} to ${hi}, bro — keeping ${f.pacingValue}` }
}

/** Parses daily cap / water interval / water target with validateConfig's ranges; blank cap = null (plan's target). */
export function parseNumber(f: Form, field: NumberField, text: string): Partial<Form> {
  const [lo, hi] = CONFIG_RANGES[field]
  const texts = { ...f.numberTexts, [field]: text }
  const hints = { ...f.numberHints }
  delete hints[field]
  if (field === 'dailyCap' && text.trim() === '') return { dailyCap: null, numberTexts: texts, numberHints: hints }
  const n = /^\s*\d+\s*$/.test(text) ? Number(text) : NaN
  if (Number.isInteger(n) && n >= lo && n <= hi) return { [field]: n, numberTexts: texts, numberHints: hints }
  const keep = f[field] ?? "the plan's target"
  hints[field] = `Enter a whole number from ${lo} to ${hi}${field === 'dailyCap' ? ' (or leave blank)' : ''}, bro — keeping ${keep}`
  return { numberTexts: texts, numberHints: hints }
}

export function setNumber($: Dollar, field: NumberField, text: string): Promise<void> {
  return editForm($, (f) => parseNumber(f, field, text))
}

export function readOnboarding($: Dollar): Promise<Form | null> {
  return read($, onboarding)
}

/** Applies `fn` to the form (seeded from the current config when there is none yet). Never throws. */
export async function editForm($: Dollar, fn: (f: Form) => Partial<Form>): Promise<void> {
  try {
    const snap = await readSnapshot($)
    await update($, onboarding, (cur) => {
      const f = cur ?? formFrom(snap)
      return { ...f, ...fn(f) }
    })
  } catch (err) {
    await reportError($, err)
  }
}

/** Opens a fresh onboarding form in the pane. */
export async function startOnboarding($: Dollar): Promise<void> {
  try { await update($, onboarding, () => null) } catch (err) { await reportError($, err) }
  await setView($, 'onboarding')
}

/** First run (no config.json yet): open onboarding. Never throws. */
export async function onboardIfFirstRun($: Dollar): Promise<void> {
  try {
    const st = await getStorage($)
    if (await st.isFirstRun()) await startOnboarding($)
  } catch (err) {
    await reportError($, err)
  }
}

export function setLimit($: Dollar, limit: Limit): Promise<void> {
  return editForm($, (f) => ({ limits: f.limits.includes(limit) ? f.limits.filter((l) => l !== limit) : [...f.limits, limit] }))
}

export function setPacingMode($: Dollar, mode: PacingMode): Promise<void> {
  return editForm($, (f) => {
    if (mode === f.pacingMode) return {}
    const n = PACING_DEFAULTS[mode]
    return { pacingMode: mode, pacingValue: n, pacingText: String(n), pacingHint: null }
  })
}

export function setPacingText($: Dollar, text: string): Promise<void> {
  return editForm($, (f) => parsePacing(f, text))
}

export function setNotes($: Dollar, text: string): Promise<void> {
  return editForm($, () => ({ notes: text.slice(0, MAX_NOTES) }))
}

/** Saves config (and plan), resets progress on a level change, clears the form, shows today. */
async function commit($: Dollar, f: Form, plan: Plan | 'keep'): Promise<void> {
  try {
    const st = await getStorage($)
    await nowOf($)
    const firstRun = await st.isFirstRun()
    const { config: prev, trusted: prevTrusted } = await st.loadConfig()
    const config = configFrom(f, prev)
    let toSave: Plan
    if (plan === 'keep') {
      const { plan: cur } = await st.loadPlan(prev, prevTrusted)
      const v = validatePlan(sanitizePlan({ ...cur, goal: config.goal, level: config.level }), config.limits)
      if (!v.ok) {
        await update($, onboarding, (c) => (c === null ? c : { ...c, confirmGoal: false, errors: v.errors }))
        return
      }
      toSave = sanitizePlan(v.plan)
    } else {
      toSave = sanitizePlan(plan)
    }
    await st.saveConfig(config)
    await st.savePlan(toSave)
    // An untrusted prev.level is a default, not what progress was earned at: matchLevel decides later.
    if (!firstRun && prevTrusted && prev.level !== config.level) {
      await st.mutateState(config, (s) => ({ state: { ...s, progress: {}, progressLevel: config.level }, result: null }))
    }
    await update($, onboarding, () => null)
    await safeRefresh($)
    await setView($, 'today')
  } catch (err) {
    await reportError($, err)
  }
}

async function current($: Dollar): Promise<Form> {
  return (await readOnboarding($)) ?? formFrom(await readSnapshot($))
}

/** Runs the model flow and shows the review. */
export async function design($: Dollar & ModelDollar): Promise<void> {
  // Test-and-set: a second Continue/Regenerate while one design runs does nothing.
  let f: Form | null = null
  try {
    const snap = await readSnapshot($)
    await update($, onboarding, (cur) => {
      const g = cur ?? formFrom(snap)
      f = g.working ? null : g
      return g.working ? g : { ...g, working: true, errors: [], confirmGoal: false }
    })
  } catch (err) {
    await reportError($, err)
    return
  }
  const form = f as Form | null // assigned inside the updater
  if (form === null) return
  try {
    const r = await designYourOwn($, { goal: form.goal, level: form.level, limits: form.limits, notes: form.notes })
    await editForm($, () => ({ working: false, draft: r.plan, fellBack: r.fellBack, errors: [] }))
    await setView($, 'review')
  } catch (err) {
    await editForm($, () => ({ working: false }))
    await reportError($, err)
  }
}

/** The onboarding form's Continue. */
export async function continueOnboarding($: Dollar & ModelDollar): Promise<void> {
  const f = await current($)
  if (f.planChoice === 'custom') return design($)
  if (f.planChoice === 'keep') {
    const snap = await readSnapshot($)
    if (snap !== null && snap.config.goal !== f.goal) return editForm($, () => ({ confirmGoal: true }))
    return commit($, f, 'keep')
  }
  return commit($, f, premadePlan(f.goal, f.level, f.limits))
}

export async function keepPlan($: Dollar): Promise<void> {
  return commit($, await current($), 'keep')
}

export async function usePremade($: Dollar): Promise<void> {
  const f = await current($)
  return commit($, f, premadePlan(f.goal, f.level, f.limits))
}

/** −/+ on the chosen level's amount: 1 rep or 5 s, held to the validation bounds. */
export function adjust($: Dollar, id: string, dir: 1 | -1): Promise<void> {
  return editForm($, (f) => {
    if (f.draft === null) return {}
    const exercises = f.draft.exercises.map((x) => {
      if (x.id !== id) return x
      const [lo, hi] = UNIT_BOUNDS[x.unit], step = UNIT_STEP[x.unit]
      const v = Math.min(hi, Math.max(lo, x.base[f.level] + dir * step))
      return { ...x, base: { ...x.base, [f.level]: v } }
    })
    return { draft: { ...f.draft, exercises }, errors: [] }
  })
}

/** −/+ on a group's weight in the draft: step 1, 0–10. */
export function adjustWeight($: Dollar, group: Group, dir: 1 | -1): Promise<void> {
  return editForm($, (f) => {
    if (f.draft === null) return {}
    const w = Math.min(MAX_WEIGHT, Math.max(0, (f.draft.groupWeights[group] ?? 0) + dir))
    return { draft: { ...f.draft, groupWeights: { ...f.draft.groupWeights, [group]: w } }, errors: [] }
  })
}

export function removeExercise($: Dollar, id: string): Promise<void> {
  return editForm($, (f) => (f.draft === null ? {} : { draft: { ...f.draft, exercises: f.draft.exercises.filter((x) => x.id !== id) }, errors: [] }))
}

/** Accept: the edited plan is validated again and saved only when valid. */
export async function accept($: Dollar): Promise<void> {
  const f = await current($)
  if (f.draft === null) return
  // A custom draft gets the custom checks again (bounded strings, ids, count, weights ≤ 10).
  const v = f.draft.source === 'custom' ? validateCustomPlan(f.draft, f) : validatePlan(sanitizePlan(f.draft), f.limits)
  if (!v.ok) return editForm($, () => ({ errors: v.errors }))
  return commit($, f, v.plan)
}
