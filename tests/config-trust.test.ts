import { test, expect } from 'claude-code/testing'
import { memoryFs } from '../src/io/fs-like'
import { createStorage } from '../src/io/storage'
import { defaultConfig, emptyState } from '../src/core/validate'
import { premadePlan } from '../src/core/plans'
import { buildSnapshot, CONFIG_NOTICE } from '../src/app/session'
import type { Config } from '../src/core/types'

const HOME = '/home/u'
const D = `${HOME}/.claude-workout`
const NOW = new Date(2026, 11, 8, 12, 0).getTime()
const adv: Config = { ...defaultConfig(), goal: 'build-muscle', level: 'advanced' }

async function seeded() {
  const fs = memoryFs()
  const st = createStorage(fs, HOME, { now: () => NOW })
  await st.saveConfig(adv)
  await st.savePlan(premadePlan(adv.goal, adv.level, adv.limits))
  await st.mutateState(adv, (s) => ({ state: { ...emptyState(s.day), progress: { 'push-up': 15 }, progressLevel: 'advanced' }, result: null }))
  return { fs, st }
}
const prog = async (st: ReturnType<typeof createStorage>) => {
  const s = await st.loadState(adv)
  return { progress: s.progress, level: s.progressLevel }
}
const KEPT = { progress: { 'push-up': 15 }, level: 'advanced' }

test('corrupt config.json never resets progress, before or after it is fixed; plan untouched; notice shown', async () => {
  const { fs, st } = await seeded()
  const planBefore = fs.files.get(`${D}/plan.json`)
  const planV = fs.versions.get(`${D}/plan.json`)
  fs.files.set(`${D}/config.json`, '{')
  const snap = await buildSnapshot(st, NOW)
  expect(snap.notice).toBe(CONFIG_NOTICE)
  expect(await prog(st)).toEqual(KEPT)
  expect(fs.files.get(`${D}/plan.json`)).toBe(planBefore)
  expect(fs.versions.get(`${D}/plan.json`)).toBe(planV)
  await st.saveConfig(adv)
  const ok = await buildSnapshot(st, NOW)
  expect(ok.notice).toBe(null)
  expect(await prog(st)).toEqual(KEPT)
})

test('a typo in level is untrusted: no reset', async () => {
  const { fs, st } = await seeded()
  fs.files.set(`${D}/config.json`, JSON.stringify({ ...adv, level: 'advancd' }))
  const snap = await buildSnapshot(st, NOW)
  expect(snap.notice).toBe(CONFIG_NOTICE)
  expect(await prog(st)).toEqual(KEPT)
})

test('a genuinely changed valid level still resets progress', async () => {
  const { st } = await seeded()
  await st.saveConfig({ ...adv, level: 'intermediate' })
  const snap = await buildSnapshot(st, NOW)
  expect(snap.notice).toBe(null)
  expect(await prog(st)).toEqual({ progress: {}, level: 'intermediate' })
})

test('first run is untrusted without a notice', async () => {
  const st = createStorage(memoryFs(), HOME, { now: () => NOW })
  const snap = await buildSnapshot(st, NOW)
  expect(snap.notice).toBe(null)
  await st.saveConfig(defaultConfig())
  expect((await st.loadConfig()).trusted).toBe(true)
})

test('premade rebuild write is compare-and-set: a concurrent custom plan survives', async () => {
  const fs = memoryFs()
  const st = createStorage(fs, HOME, { now: () => NOW })
  await st.savePlan(premadePlan('general-fitness', 'beginner', []))
  const custom = { ...premadePlan('build-muscle', 'beginner', []), source: 'custom' as const }
  const origRead = fs.read.bind(fs)
  let swapped = false
  fs.read = async (p: string) => {
    const t = await origRead(p)
    if (p.endsWith('/plan.json') && !swapped) { swapped = true; await fs.write(p, JSON.stringify(custom, null, 2)) }
    return t
  }
  await st.loadPlan({ ...defaultConfig(), goal: 'build-muscle', level: 'advanced' }, true)
  expect(JSON.parse(fs.files.get(`${D}/plan.json`)!).source).toBe('custom')
})

test('untrusted config: premade plan on disk is not rebuilt', async () => {
  const fs = memoryFs()
  const st = createStorage(fs, HOME, { now: () => NOW })
  const old = premadePlan('general-fitness', 'beginner', [])
  await st.savePlan(old)
  const v = fs.versions.get(`${D}/plan.json`)
  const r = await st.loadPlan({ ...defaultConfig(), goal: 'build-muscle' }, false)
  expect(r.plan).toEqual(old)
  expect(fs.versions.get(`${D}/plan.json`)).toBe(v)
})

test('untrusted config: a custom plan keeps its own level', async () => {
  const fs = memoryFs()
  const st = createStorage(fs, HOME, { now: () => NOW })
  const custom = { ...premadePlan('build-muscle', 'advanced', []), source: 'custom' as const }
  await st.savePlan(custom)
  expect((await st.loadPlan(defaultConfig(), false)).plan.level).toBe('advanced')
  expect((await st.loadPlan({ ...defaultConfig(), level: 'beginner' }, true)).plan.level).toBe('beginner')
})
