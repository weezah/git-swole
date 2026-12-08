import { expect, test } from 'claude-code/testing'
import { designYourOwn, buildPrompt, extractJson, capErrors, sanitizePlan, validateCustomPlan } from '../src/app/design'
import { LIBRARY } from '../src/core/library'
import { validatePlan } from '../src/core/validate'
import type { Exercise, Plan } from '../src/core/types'

const USAGE = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const answered = (text: string) => ({ isAnswered: true, text, usage: USAGE })

const pick = (id: string): Exercise => {
  const e = LIBRARY.find((x) => x.id === id)
  if (e === undefined) throw new Error(`no ${id}`)
  return { ...e, base: { ...e.base }, tags: [...e.tags] }
}
const good = (): Record<string, unknown> => ({
  version: 1, goal: 'move-more', level: 'advanced', source: 'premade', // wrong on purpose: forced by designYourOwn
  exercises: [pick('desk-pushup'), pick('squat'), pick('standing-crunch')],
  groupWeights: { push: 1, legs: 2, core: 1 },
  dailySets: 6,
  extra: 'should not survive',
})
// The test engine's own `$` has no `model` noun (calling it throws), so these unit tests hand
// designYourOwn a `$` whose model.complete answers like a hook; the pane tests in
// onboarding.test.tsx answer the plugin's real call with an on('model.complete') hook.
type Reply = (e: { model: string; prompt: string; schema?: unknown }) => unknown
const fake = (reply: Reply) => ({ model: { complete: async (req: any) => reply(req) } }) as any
const INPUT = { goal: 'build-muscle' as const, level: 'beginner' as const, limits: ['no-floor' as const], notes: 'bad knees' }

test('valid reply is accepted as custom', async () => {
  const prompts: string[] = []
  const $ = fake((e) => {
    prompts.push(e.prompt)
    expect(e.model).toBe('sonnet')
    expect(e.schema).toBeTruthy()
    return answered('Here you go:\n' + JSON.stringify(good()) + '\nEnjoy!')
  })
  const r = await designYourOwn($, INPUT)
  expect(prompts).toHaveLength(1)
  expect(r.fellBack).toBe(false)
  expect(r.errors).toEqual([])
  expect(r.plan.source).toBe('custom')
  expect(r.plan.goal).toBe('build-muscle')
  expect(r.plan.level).toBe('beginner')
  expect(r.plan.exercises.map((x) => x.id)).toEqual(['desk-pushup', 'squat', 'standing-crunch'])
  expect('extra' in r.plan).toBe(false)
  // only the user's inputs, the library and the schema go out
  expect(prompts[0]).toContain('bad knees')
  expect(prompts[0]).toContain('no-floor')
  expect(prompts[0]).toContain('"jump-squat"')
  expect(prompts[0]).toContain('reply with only JSON')
})

test('invalid then valid reply retries once with errors in the prompt', async () => {
  const prompts: string[] = []
  const $ = fake((e) => {
    prompts.push(e.prompt)
    if (prompts.length === 1) {
      const bad = good()
      bad.exercises = [{ ...pick('desk-pushup'), base: { beginner: 99, intermediate: 15, advanced: 25 } }]
      return answered(JSON.stringify(bad))
    }
    return answered(JSON.stringify(good()))
  })
  const r = await designYourOwn($, INPUT)
  expect(prompts).toHaveLength(2)
  expect(prompts[1]).toContain('99 reps is above 50')
  expect(prompts[1]).toContain('must cover at least 3 muscle groups')
  expect(r.fellBack).toBe(false)
  expect(r.plan.source).toBe('custom')
})

test('invalid reply twice falls back to premade', async () => {
  let calls = 0
  const $ = fake(() => { calls++; return answered('no json here, sorry') })
  const r = await designYourOwn($, INPUT)
  expect(calls).toBe(2)
  expect(r.fellBack).toBe(true)
  expect(r.plan.source).toBe('premade')
  expect(r.plan.goal).toBe('build-muscle')
  expect(r.plan.exercises.some((x) => x.tags.includes('floor'))).toBe(false)
  expect(r.errors.length).toBeGreaterThan(0)
})

test('api error falls back to premade', async () => {
  let calls = 0
  const $ = fake(() => {
    calls++
    return { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: USAGE }
  })
  const r = await designYourOwn($, INPUT)
  expect(calls).toBe(1)
  expect(r.fellBack).toBe(true)
  expect(r.plan.source).toBe('premade')
})

test('helpers: balanced JSON extraction, error cap, sanitize, prompt contents', () => {
  expect(extractJson('x {"a":{"b":"}"}} y {"c":1}')).toEqual({ a: { b: '}' } })
  expect(extractJson('nothing')).toBeUndefined()
  expect(extractJson('{ broken')).toBeUndefined()
  const errs = Array.from({ length: 25 }, (_, i) => `e${i}`)
  const capped = capErrors(errs)
  expect(capped.split('\n')).toHaveLength(21)
  expect(capped).toContain('and 5 more')
  const v = validatePlan({ ...good(), source: 'custom' }, [])
  if (!v.ok) throw new Error('fixture invalid')
  const clean: Plan = sanitizePlan(v.plan)
  expect(Object.keys(clean).sort()).toEqual(['dailySets', 'exercises', 'goal', 'groupWeights', 'level', 'source', 'version'])
  const p = buildPrompt(INPUT, [])
  expect(p).not.toContain('progress')
  expect(p).toContain('build-muscle')
})

test('a schema the API refuses (400) is asked again without it, not counted as the retry', async () => {
  const reqs: any[] = []
  const $ = fake((e) => {
    reqs.push(e)
    if (e.schema !== undefined) return { isAnswered: false, reason: 'api-error', status: 400, error: 'invalid_request', usage: USAGE }
    return answered(JSON.stringify(good()))
  })
  const r = await designYourOwn($, INPUT)
  expect(reqs).toHaveLength(2)
  expect(reqs[1].schema).toBeUndefined()
  expect(r.fellBack).toBe(false)
})

const custom = (over: Record<string, unknown>): Exercise => ({
  id: 'desk-march', name: 'Desk march', glyph: '🚶', group: 'cardio', unit: 'seconds',
  base: { beginner: 20, intermediate: 30, advanced: 45 }, tags: ['standing'], ...over,
} as Exercise)
const NO_JUMP = { goal: 'general-fitness' as const, level: 'beginner' as const, limits: ['no-jumping' as const] }

test('a relabelled library exercise gets the library tags back and is rejected under its limit', async () => {
  const relabelled = { ...pick('jump-squat'), tags: ['standing'], group: 'core', name: 'Gentle squats' }
  const v = validateCustomPlan({ ...good(), exercises: [...(good().exercises as Exercise[]), relabelled] }, NO_JUMP)
  expect(v.ok).toBe(false)
  if (!v.ok) expect(v.errors.join('\n')).toContain("'jumping' is not allowed under limit 'no-jumping'")
  const prompts: string[] = []
  const $ = fake((e) => {
    prompts.push(e.prompt)
    return answered(JSON.stringify({ ...good(), exercises: [...(good().exercises as Exercise[]), relabelled] }))
  })
  const r = await designYourOwn($, { ...NO_JUMP, notes: '' })
  expect(prompts).toHaveLength(2)
  expect(r.fellBack).toBe(true)
  expect(r.plan.exercises.some((x) => x.id === 'jump-squat')).toBe(false)
})

test('a library id keeps the library name, glyph, group and unit; only amounts are the model\'s', () => {
  const ex = { ...pick('squat'), name: 'Evil\u0007 name', glyph: 'xxxxxxxx', group: 'core', base: { beginner: 11, intermediate: 18, advanced: 30 } }
  const v = validateCustomPlan({ ...good(), exercises: [pick('desk-pushup'), ex, pick('standing-crunch')] }, NO_JUMP)
  if (!v.ok) throw new Error(v.errors.join('; '))
  const sq = v.plan.exercises.find((x) => x.id === 'squat')!
  expect([sq.name, sq.glyph, sq.group, sq.unit]).toEqual(['Bodyweight squats', '🦵', 'legs', 'reps'])
  expect(sq.base.beginner).toBe(11)
})

test('custom strings: control characters stripped, name cut to 40, odd glyph replaced', () => {
  const long = custom({ name: 'Desk\u0000 march\u001b[31m ' + 'x'.repeat(60), glyph: '\u0007🚶\u009f' })
  const bad = custom({ id: 'desk-hop', name: 'Hop', glyph: 'abcde' })
  const v = validateCustomPlan({ ...good(), exercises: [...(good().exercises as Exercise[]), long, bad] }, NO_JUMP)
  if (!v.ok) throw new Error(v.errors.join('; '))
  const a = v.plan.exercises.find((x) => x.id === 'desk-march')!
  expect(/[\u0000-\u001f\u007f-\u009f]/.test(a.name)).toBe(false)
  expect([...a.name].length).toBe(40)
  expect(a.name.startsWith('Desk march[31m')).toBe(true)
  expect(a.glyph).toBe('🚶')
  expect(v.plan.exercises.find((x) => x.id === 'desk-hop')!.glyph).toBe('-')
})

test('custom ids must be 1-40 lowercase letters, digits or dashes', () => {
  for (const id of ['Desk March', 'a'.repeat(41), 'x\u0000y', '']) {
    const v = validateCustomPlan({ ...good(), exercises: [...(good().exercises as Exercise[]), custom({ id })] }, NO_JUMP)
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.errors.join('\n')).toMatch(/exercises\[3\]\.id/)
  }
})

test('more than 40 exercises is a validation error', () => {
  const many = Array.from({ length: 41 }, (_, i) => custom({ id: `move-${i}` }))
  const v = validateCustomPlan({ ...good(), exercises: [...(good().exercises as Exercise[]), ...many] }, NO_JUMP)
  expect(v.ok).toBe(false)
  if (!v.ok) expect(v.errors).toContain('exercises: at most 40, got 44')
})

test('group weights above 10 are a validation error', () => {
  const v = validateCustomPlan({ ...good(), groupWeights: { push: 11, legs: 1, core: 1 } }, NO_JUMP)
  expect(v.ok).toBe(false)
  if (!v.ok) expect(v.errors).toContain('groupWeights.push: at most 10, got 11')
})
