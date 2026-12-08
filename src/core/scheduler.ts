import { GROUPS } from './types'
import type { Exercise, Group, Plan, State } from './types'
import { amountFor } from './plans'

export function pickNext(
  plan: Plan,
  state: State,
  opts?: { excludeGroups?: Group[] },
): { exercise: Exercise; amount: number } | null {
  const present = GROUPS.filter(
    (g) => (plan.groupWeights[g] ?? 0) > 0 && plan.exercises.some((e) => e.group === g),
  )
  if (present.length === 0) return null

  const sumW = present.reduce((a, g) => a + (plan.groupWeights[g] ?? 0), 0)
  const total = state.resolvedToday + 1
  const deficit = (g: Group) => ((plan.groupWeights[g] ?? 0) / sumW) * total - (state.doneByGroup[g] ?? 0)

  const excluded = opts?.excludeGroups ?? []
  let candidates = present.filter((g) => g !== state.lastGroup && !excluded.includes(g))
  if (candidates.length === 0) candidates = present.filter((g) => !excluded.includes(g))
  if (candidates.length === 0) candidates = present

  // GROUPS order is preserved, so strict > keeps the earliest group on ties.
  let best = candidates[0]!
  for (const g of candidates) if (deficit(g) > deficit(best)) best = g

  let pick: Exercise | null = null
  for (const e of plan.exercises) {
    if (e.group !== best) continue
    if (pick === null || (state.lastDoneAt[e.id] ?? 0) < (state.lastDoneAt[pick.id] ?? 0)) pick = e
  }
  if (!pick) return null
  return { exercise: pick, amount: amountFor(pick, plan.level, state) }
}
