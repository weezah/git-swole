import { test, expect } from 'claude-code/testing'
import { pickNext } from '../src/core/scheduler'
import { premadePlan } from '../src/core/plans'
import { GROUPS } from '../src/core/types'
import type { Plan, State } from '../src/core/types'

function freshState(): State {
  return { version: 1, day: '2026-12-08', pending: null, lastResolvedAt: null, promptsSinceLast: 0,
    resolvedToday: 0, doneByGroup: {}, lastGroup: null, lastDoneAt: {}, progress: {},
    lastProgressionDay: null, water: { count: 0, lastAt: null, remindedAt: null },
    pausedDay: null, summaryOfferedFor: null, summaryDueFor: null, usageLoggedDay: null,
    lastProgression: [], progressLevel: null }
}

function applyDone(s: State, group: State['lastGroup'], id: string, t: number): State {
  return { ...s, resolvedToday: s.resolvedToday + 1, lastGroup: group,
    doneByGroup: { ...s.doneByGroup, [group!]: (s.doneByGroup[group!] ?? 0) + 1 },
    lastDoneAt: { ...s.lastDoneAt, [id]: t } }
}

const plan = () => premadePlan('general-fitness', 'beginner', [])

test('balances groups over a day', () => {
  const p = plan()
  const sum = GROUPS.reduce((a, g) => a + (p.groupWeights[g] ?? 0), 0)
  let s = freshState()
  for (let t = 1; t <= 8; t++) {
    const r = pickNext(p, s)!
    s = applyDone(s, r.exercise.group, r.exercise.id, t)
  }
  for (const g of GROUPS) {
    const share = ((p.groupWeights[g] ?? 0) / sum) * 8
    expect((s.doneByGroup[g] ?? 0) <= Math.ceil(share) + 1).toBe(true)
    if ((p.groupWeights[g] ?? 0) > 0) expect((s.doneByGroup[g] ?? 0) >= Math.floor(share) - 1).toBe(true)
  }
})

test('never repeats lastGroup when another group exists', () => {
  const p = plan()
  for (const g of GROUPS) {
    const r = pickNext(p, { ...freshState(), lastGroup: g, resolvedToday: 3 })!
    expect(r.exercise.group === g).toBe(false)
  }
})

test('excludeGroups is honored', () => {
  const p = plan()
  const ex = GROUPS.filter((g) => g !== 'legs')
  const r = pickNext(p, freshState(), { excludeGroups: ex })!
  expect(r.exercise.group).toBe('legs')
  const r2 = pickNext(p, freshState(), { excludeGroups: ['push', 'pull'] })!
  expect(r2.exercise.group === 'push' || r2.exercise.group === 'pull').toBe(false)
})

test('falls back when exclusions leave no candidate', () => {
  const p = plan()
  const r = pickNext(p, { ...freshState(), lastGroup: 'legs' }, { excludeGroups: GROUPS.filter((g) => g !== 'legs') })!
  expect(r.exercise.group).toBe('legs')
  const r2 = pickNext(p, freshState(), { excludeGroups: [...GROUPS] })
  expect(r2 === null).toBe(false)
})

test('rotates exercises within a group', () => {
  const p = plan()
  const inGroup = p.exercises.filter((e) => e.group === 'legs')
  expect(inGroup.length >= 2).toBe(true)
  const only: Plan = { ...p, exercises: inGroup, groupWeights: { legs: 1 } }
  let s = freshState()
  const seen: string[] = []
  for (let t = 1; t <= inGroup.length; t++) {
    const r = pickNext(only, { ...s, lastGroup: null })!
    seen.push(r.exercise.id)
    s = applyDone(s, 'legs', r.exercise.id, t)
  }
  expect(new Set(seen).size).toBe(inGroup.length)
})

test('empty groups are skipped', () => {
  const p = plan()
  const noCore: Plan = { ...p, exercises: p.exercises.filter((e) => e.group !== 'core'),
    groupWeights: { ...p.groupWeights, core: 10 } }
  let s = freshState()
  for (let t = 1; t <= 10; t++) {
    const r = pickNext(noCore, s)!
    expect(r.exercise.group === 'core').toBe(false)
    s = applyDone(s, r.exercise.group, r.exercise.id, t)
  }
})

test('no exercises returns null; amount uses progress; pure', () => {
  expect(pickNext({ ...plan(), exercises: [] }, freshState())).toBe(null)
  const p = plan()
  const first = p.exercises[0]!
  const only: Plan = { ...p, exercises: [first], groupWeights: { [first.group]: 1 } }
  const st = { ...freshState(), progress: { [first.id]: 42 } }
  const snap = JSON.stringify([only, st])
  expect(pickNext(only, st)!.amount).toBe(42)
  expect(JSON.stringify([only, st])).toBe(snap)
})
