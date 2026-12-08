import { drinkWater, done, skip, snooze } from '../app/actions'
import { act, loadSummaryMarkdown, nowOf, readSnapshot, setView } from '../app/session'
import type { Snapshot } from '../app/session'
import { dayStart } from '../core/day'
import { capFor, isWaterDue } from '../core/pacing'
import { GROUPS } from '../core/types'
import { ActionButtons } from './action-buttons'

const MIN = 60_000
const mins = (ms: number) => Math.max(1, Math.ceil(ms / MIN))

/** Status line shown when there is no actionable card. */
export function nextText(snap: Snapshot, now: number): string {
  const { state, config, plan } = snap
  if (state.pausedDay === state.day) return 'Paused today'
  if (plan.exercises.length === 0) return 'No exercises match your limits — run /workout setup'
  const p = state.pending
  if (p !== null && p.snoozedUntil !== null && p.snoozedUntil > now) return `next in ${mins(p.snoozedUntil - now)} min`
  if (state.resolvedToday >= capFor(config, plan)) return 'Daily goal reached'
  const pace = config.pacing
  if (pace.mode === 'time') {
    const ref = state.lastResolvedAt ?? dayStart(state.day, config.dayStartsAtHour)
    return `next in ${mins(ref + pace.minutes * MIN - now)} min`
  }
  if (pace.mode === 'prompts') {
    const left = Math.max(1, pace.everyN - state.promptsSinceLast)
    return `next after ${left} more prompt${left === 1 ? '' : 's'}`
  }
  return 'next during the next long task'
}

export async function Pane($: any, e: any) {
  const { Box, Text, Button, Progress, Markdown } = $.ui.resolve(e)
  const snap: Snapshot | null = await readSnapshot($)
  if (snap === null) return <Text dimColor>Loading…</Text>
  if (snap.view === 'summary') {
    const text = await loadSummaryMarkdown($, snap)
    return (
      <Box flexDirection="column">
        <Markdown text={text} />
        <Button key="got-it" label="Got it" hotkey="g" hover={{ bold: true, scope: 'got-it' }}
          onPress={() => setView($, 'today')} />
      </Box>
    )
  }
  if (snap.view !== 'today') return <Text dimColor>{snap.view} view is coming soon.</Text>

  const now = await nowOf($)
  const { state, plan, config } = snap
  const cap = capFor(config, plan)
  const p = state.pending
  const actionable = p !== null && (p.snoozedUntil === null || p.snoozedUntil <= now) && state.pausedDay !== state.day
  const ex = p === null ? undefined : plan.exercises.find((x) => x.id === p.exerciseId)
  const run = (fn: (ctx: any, id: string) => Promise<unknown>) =>
    () => (p === null ? undefined : act($, (ctx) => fn(ctx, p.exerciseId)))
  const totalWeight = GROUPS.reduce((n, g) => n + (plan.groupWeights[g] ?? 0), 0)
  const rows = GROUPS.filter((g) => (plan.groupWeights[g] ?? 0) > 0 && plan.exercises.some((x) => x.group === g))
  const waterDue = isWaterDue(config, state, now)

  return (
    <Box flexDirection="column">
      <Box>
        <Text bold>Today</Text>
        <Text>  🔥 {snap.streak}</Text>
      </Box>
      {actionable && p !== null ? (
        <Box flexDirection="column">
          <Text dimColor>{p.group}</Text>
          <Text>{ex?.glyph ?? ''} {p.amount} {p.unit === 'seconds' ? 's ' : ''}{ex?.name ?? p.exerciseId}</Text>
          <ActionButtons
            ui={{ Box, Button, Text }}
            onDone={run(done)}
            onSnooze={run(snooze)}
            onSkip={run(skip)}
          />
        </Box>
      ) : (
        <Text dimColor>{nextText(snap, now)}</Text>
      )}
      <Text>Sets {state.resolvedToday} / {cap}</Text>
      <Progress label="Sets" value={state.resolvedToday} max={cap} />
      {rows.map((g) => {
        const share = totalWeight === 0 ? 0 : Math.ceil(((plan.groupWeights[g] ?? 0) / totalWeight) * cap)
        return <Progress label={g} value={state.doneByGroup[g] ?? 0} max={Math.max(1, share)} />
      })}
      <Box>
        <Text>💧 {state.water.count} / {config.water.target}  </Text>
        <Button
          key="water"
          label="+"
          hotkey="w"
          variant={waterDue ? 'primary' : undefined}
          hover={{ bold: true, scope: 'water' }}
          onPress={() => act($, (ctx) => drinkWater(ctx))}
        />
      </Box>
      {snap.notice !== null && <Text dimColor>{snap.notice}</Text>}
    </Box>
  )
}
