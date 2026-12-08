// "Design your own": the mod's only model call. One request (plus at most one retry
// carrying the validation errors); anything unusable falls back to the premade plan.
// Health-data minimization: the prompt holds only goal, level, limits, notes, the
// library, the plan shape and the bounds. Nothing else is read from disk for it.
import type { ModelCompleteRequest, ModelCompleteResult } from 'claude-code'
import type { Exercise, Goal, Level, Limit, Plan } from '../core/types'
import { GROUPS } from '../core/types'
import { LIBRARY } from '../core/library'
import { premadePlan } from '../core/plans'
import { REPS_MAX, REPS_MIN, SECS_MAX, SECS_MIN, validatePlan } from '../core/validate'

export type DesignInput = { goal: Goal; level: Level; limits: Limit[]; notes: string }
export type DesignResult = { plan: Plan; fellBack: boolean; errors: string[] }
export type ModelDollar = { model: { complete(request: ModelCompleteRequest): Promise<ModelCompleteResult> } }

const LEVELS = ['beginner', 'intermediate', 'advanced'] as const
const MAX_ERRORS = 20

const EXERCISE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'name', 'glyph', 'group', 'unit', 'base', 'tags'],
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    glyph: { type: 'string' },
    group: { type: 'string', enum: [...GROUPS] },
    unit: { type: 'string', enum: ['reps', 'seconds'] },
    base: {
      type: 'object',
      additionalProperties: false,
      required: [...LEVELS],
      properties: { beginner: { type: 'integer' }, intermediate: { type: 'integer' }, advanced: { type: 'integer' } },
    },
    tags: { type: 'array', items: { type: 'string', enum: ['floor', 'equipment', 'jumping', 'standing', 'desk-friendly'] } },
  },
}

/** The plan's JSON schema: sent as structured output and spelled in the prompt too. */
export const PLAN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['version', 'goal', 'level', 'source', 'exercises', 'groupWeights', 'dailySets'],
  properties: {
    version: { type: 'integer', enum: [1] },
    goal: { type: 'string', enum: ['build-muscle', 'general-fitness', 'move-more'] },
    level: { type: 'string', enum: [...LEVELS] },
    source: { type: 'string', enum: ['custom'] },
    exercises: { type: 'array', items: EXERCISE_SCHEMA },
    groupWeights: {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(GROUPS.map((g) => [g, { type: 'number' }])),
    },
    dailySets: { type: 'integer' },
  },
}

const LIMIT_RULES: Record<Limit, string> = {
  'no-floor': "no exercise tagged 'floor'",
  'no-equipment': "no exercise tagged 'equipment'",
  'no-jumping': "no exercise tagged 'jumping'",
}

/** Caps an error list for the retry prompt: the first 20 lines, then "and N more". */
export function capErrors(errors: readonly string[]): string {
  const head = errors.slice(0, MAX_ERRORS).map((e) => `- ${e}`)
  if (errors.length > MAX_ERRORS) head.push(`- and ${errors.length - MAX_ERRORS} more`)
  return head.join('\n')
}

/** The prompt: the user's choices, the library, the shape and the bounds; errors from a failed try if any. */
export function buildPrompt(input: DesignInput, errors: readonly string[]): string {
  const library = LIBRARY.map((e) => ({ id: e.id, name: e.name, group: e.group, unit: e.unit, tags: e.tags, base: e.base }))
  const limits = input.limits.length === 0 ? 'none' : input.limits.map((l) => `${l} (${LIMIT_RULES[l]})`).join('; ')
  const lines = [
    'Design a plan of short exercise breaks for someone working at a computer.',
    '',
    `Goal: ${input.goal}`,
    `Level: ${input.level}`,
    `Limits: ${limits}`,
    `Notes from the person: ${input.notes.trim() === '' ? '(none)' : input.notes.trim()}`,
    '',
    'Exercise library (JSON). Reuse these (same id, name, group, unit, tags, base) or define new exercises in the same shape:',
    JSON.stringify(library),
    '',
    'Plan shape (JSON schema):',
    JSON.stringify(PLAN_SCHEMA),
    '',
    'Rules:',
    `- every base amount (beginner, intermediate, advanced) is a whole number: reps ${REPS_MIN}-${REPS_MAX}, seconds ${SECS_MIN}-${SECS_MAX}`,
    '- at least 3 muscle groups covered by exercises whose group has a weight above 0 in groupWeights',
    `- groupWeights keys are muscle groups (${GROUPS.join(', ')}), values are numbers from 0 to ${MAX_WEIGHT}`,
    `- at most ${MAX_EXERCISES} exercises; ids are 1-40 lowercase letters, digits or dashes; names at most ${MAX_NAME} characters`,
    '- dailySets is a whole number from 1 to 50',
    '- exercise ids are unique; glyph is one emoji',
    `- respect the limits: ${limits}`,
    `- version 1, goal "${input.goal}", level "${input.level}", source "custom"`,
  ]
  if (errors.length > 0) {
    lines.push('', 'Your previous reply was rejected for these problems:', capErrors(errors), 'Fix them and send the whole plan again.')
  }
  lines.push('', 'Answer with the plan object; reply with only JSON, no prose and no code fence.')
  return lines.join('\n')
}

/** The first balanced {...} block in `text`, parsed; undefined when there is none or it isn't JSON. */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{')
  if (start < 0) return undefined
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    else if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)) } catch { return undefined }
      }
    }
  }
  return undefined
}

/** A fresh Plan holding only the plan's own fields (validatePlan hands back its input object). */
export function sanitizePlan(p: Plan): Plan {
  const exercises: Exercise[] = p.exercises.map((e) => ({
    id: e.id, name: e.name, glyph: e.glyph, group: e.group, unit: e.unit,
    base: { beginner: e.base.beginner, intermediate: e.base.intermediate, advanced: e.base.advanced },
    tags: [...e.tags],
  }))
  const groupWeights: Plan['groupWeights'] = {}
  for (const g of GROUPS) {
    const w = p.groupWeights[g]
    if (w !== undefined) groupWeights[g] = w
  }
  return { version: 1, goal: p.goal, level: p.level, source: p.source, exercises, groupWeights, dailySets: p.dailySets }
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g
const ID_RE = /^[a-z0-9-]{1,40}$/
export const MAX_EXERCISES = 40
export const MAX_NAME = 40
export const MAX_WEIGHT = 10
const MAX_GLYPH = 4

/**
 * Library ids keep the library's own name, glyph, group, unit and tags (only the amounts are
 * the model's), so relabelling can't slip an exercise past a limit. Other exercises get their
 * strings bounded: control characters stripped, name cut to 40, an odd glyph replaced by '•'.
 */
function normalizeExercise(e: unknown): unknown {
  if (!isRec(e)) return e
  const lib = typeof e.id === 'string' ? LIBRARY.find((x) => x.id === e.id) : undefined
  if (lib !== undefined) {
    return { ...e, name: lib.name, glyph: lib.glyph, group: lib.group, unit: lib.unit, tags: [...lib.tags] }
  }
  const out: Record<string, unknown> = { ...e }
  if (typeof e.name === 'string') out.name = [...e.name.replace(CONTROL, '').trim()].slice(0, MAX_NAME).join('')
  const glyph = typeof e.glyph === 'string' ? e.glyph.replace(CONTROL, '').trim() : ''
  out.glyph = glyph !== '' && [...glyph].length <= MAX_GLYPH ? glyph : '•'
  return out
}

/** Checks a custom plan needs beyond validatePlan: id form, exercise count, weight ceiling. */
function customErrors(raw: Record<string, unknown>): string[] {
  const errors: string[] = []
  if (Array.isArray(raw.exercises)) {
    if (raw.exercises.length > MAX_EXERCISES) errors.push(`exercises: at most ${MAX_EXERCISES}, got ${raw.exercises.length}`)
    raw.exercises.forEach((e, i) => {
      if (isRec(e) && typeof e.id === 'string' && !ID_RE.test(e.id)) {
        errors.push(`exercises[${i}].id: must be 1-40 lowercase letters, digits or dashes`)
      }
    })
  }
  if (isRec(raw.groupWeights)) {
    for (const [g, w] of Object.entries(raw.groupWeights)) {
      if (typeof w === 'number' && w > MAX_WEIGHT) errors.push(`groupWeights.${g}: at most ${MAX_WEIGHT}, got ${w}`)
    }
  }
  return errors
}

/**
 * Validates a model-made (or hand-edited custom) plan: version, source 'custom' and the user's
 * goal/level are forced, library exercises re-labelled from the library, strings bounded.
 */
export function validateCustomPlan(
  raw: unknown, input: Pick<DesignInput, 'goal' | 'level' | 'limits'>,
): { ok: true; plan: Plan } | { ok: false; errors: string[] } {
  if (!isRec(raw)) return { ok: false, errors: ['reply: no JSON plan object found'] }
  const exercises = Array.isArray(raw.exercises) ? raw.exercises.map(normalizeExercise) : raw.exercises
  const forced = { ...raw, exercises, version: 1, source: 'custom', goal: input.goal, level: input.level }
  const extra = customErrors(forced)
  const v = validatePlan(forced, input.limits)
  if (!v.ok) return { ok: false, errors: [...extra, ...v.errors] }
  if (extra.length > 0) return { ok: false, errors: extra }
  return { ok: true, plan: sanitizePlan(v.plan) }
}

function check(text: string, input: DesignInput): { ok: true; plan: Plan } | { ok: false; errors: string[] } {
  return validateCustomPlan(extractJson(text), input)
}

async function ask($: ModelDollar, prompt: string): Promise<ModelCompleteResult> {
  const request = { model: 'sonnet', prompt, maxTokens: 8192, timeoutMs: 120_000 }
  const r = await $.model.complete({ ...request, schema: PLAN_SCHEMA })
  // A schema the API can't use comes back as a 400: ask once more without it (the prompt spells the shape).
  if (!r.isAnswered && r.reason === 'api-error' && r.status === 400) return $.model.complete(request)
  return r
}

/** Builds a custom plan with Claude; falls back to the premade plan when no valid one comes back. */
export async function designYourOwn($: ModelDollar, input: DesignInput): Promise<DesignResult> {
  const fallback = (errors: string[]): DesignResult => ({
    plan: premadePlan(input.goal, input.level, input.limits), fellBack: true, errors,
  })
  let errors: string[] = []
  for (let attempt = 0; attempt < 2; attempt++) {
    let r: ModelCompleteResult
    try {
      r = await ask($, buildPrompt(input, errors))
    } catch (err) {
      return fallback([`model: ${err instanceof Error ? err.message : String(err)}`])
    }
    if (!r.isAnswered) return fallback([`model: ${r.reason}`])
    const v = check(r.text, input)
    if (v.ok) return { plan: v.plan, fellBack: false, errors: [] }
    errors = v.errors
  }
  return fallback(errors)
}
