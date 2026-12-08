import { drinkWater, done, skip, snooze } from '../app/actions'
import { act, loadSummaryMarkdown, nowOf, readSnapshot, setView } from '../app/session'
import type { Snapshot } from '../app/session'
import { dayStart } from '../core/day'
import { capFor, isWaterDue } from '../core/pacing'
import { GROUPS } from '../core/types'
import { ActionButtons } from './action-buttons'
import {
  FELL_BACK, accept, adjust, adjustWeight, setNumber, continueOnboarding, design, editForm, formFrom, keepPlan, readOnboarding,
  removeExercise, setLimit, setNotes, setPacingMode, setPacingText, usePremade,
} from '../app/onboarding'
import type { Form, NumberField } from '../app/onboarding'
import type { Limit } from '../core/types'

const MIN = 60_000
const mins = (ms: number) => Math.max(1, Math.ceil(ms / MIN))

/** Status line shown when there is no actionable card. */
export function nextText(snap: Snapshot, now: number): string {
  const { state, config, plan } = snap
  if (state.pausedDay === state.day) return 'Rest day. Even Zeus took rest days, bro'
  if (plan.exercises.length === 0) return 'No exercises match your limits, bro — run /swole setup'
  const p = state.pending
  if (p !== null && p.snoozedUntil !== null && p.snoozedUntil > now) return `Resting between sets. Next set in ${mins(p.snoozedUntil - now)} min`
  if (state.resolvedToday >= capFor(config, plan)) return 'Daily gains: secured 🏆 Go touch grass'
  const pace = config.pacing
  if (pace.mode === 'time') {
    const ref = state.lastResolvedAt ?? dayStart(state.day, config.dayStartsAtHour)
    return `Resting between sets. Next set in ${mins(ref + pace.minutes * MIN - now)} min`
  }
  if (pace.mode === 'prompts') {
    const left = Math.max(1, pace.everyN - state.promptsSinceLast)
    return `Next set after ${left} more prompt${left === 1 ? '' : 's'}. Stay swole`
  }
  return 'Next set drops during the next long task. Stay swole'
}

export async function Pane($: any, e: any) {
  const { Box, Text, Button, Progress, Markdown, Select, Input } = $.ui.resolve(e)
  const snap: Snapshot | null = await readSnapshot($)
  if (snap === null) return <Text dimColor>Warming up…</Text>
  if (snap.view === 'summary') {
    const text = await loadSummaryMarkdown($, snap)
    return (
      <Box flexDirection="column">
        <Markdown text={text} />
        <Button key="got-it" label="Gains noted" hotkey="g" hover={{ bold: true, scope: 'got-it' }}
          onPress={() => setView($, 'today')} />
      </Box>
    )
  }
  if (snap.view === 'onboarding' || snap.view === 'review') {
    const form = (await readOnboarding($)) ?? formFrom(snap)
    const ui = { Box, Text, Button, Progress, Select, Input }
    if (form.working) return workingView(ui)
    if (snap.view === 'review' && form.draft !== null) return reviewView($, ui, form)
    return onboardingView($, ui, form, snap.plan.source === 'custom')
  }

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
        <Text bold>Today's Gains</Text>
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
      <Text>Sets {state.resolvedToday} / {cap} 💪</Text>
      <Progress label="Gains" value={state.resolvedToday} max={cap} />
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

// ---------- onboarding and review ----------

const GOAL_OPTIONS = [
  { value: 'build-muscle', label: 'Build muscle (get swole)' },
  { value: 'general-fitness', label: 'General fitness (stay swole)' },
  { value: 'move-more', label: 'Move more (touch grass)' },
]
const LEVEL_OPTIONS = [
  { value: 'beginner', label: 'Beginner (gym newbie)' },
  { value: 'intermediate', label: 'Intermediate (I lift, bro)' },
  { value: 'advanced', label: 'Advanced (gym rat)' },
]
const PACING_OPTIONS = [
  { value: 'time', label: 'Every X minutes (on the clock)' },
  { value: 'prompts', label: 'Every N prompts (rep counter)' },
  { value: 'long-task', label: 'During long tasks (between sets)' },
]
const NUMBER_INPUTS: { field: NumberField; key: string; label: string }[] = [
  { field: 'dailyCap', key: 'daily-cap', label: 'Daily sets cap (no overtraining) ' },
  { field: 'waterInterval', key: 'water-interval', label: 'Hydrate every (min) ' },
  { field: 'waterTarget', key: 'water-target', label: 'Glasses a day (hydrate or diedrate) ' },
]
const PACING_LABEL = { time: 'Minutes', prompts: 'Prompts', 'long-task': 'Seconds of work' } as const
const LIMITS: { limit: Limit; label: string }[] = [
  { limit: 'no-floor', label: 'No floor work' },
  { limit: 'no-equipment', label: 'No equipment' },
  { limit: 'no-jumping', label: 'No jumping' },
]

type Ui = { Box: any; Text: any; Button: any; Progress: any; Select: any; Input: any }

function workingView(ui: Ui) {
  const { Box, Text, Progress } = ui
  return (
    <Box flexDirection="column">
      <Text>Pumping…</Text>
      <Progress label="Claude is programming your split" />
    </Box>
  )
}

function errorsView(ui: Ui, errors: string[]) {
  const { Box, Text } = ui
  if (errors.length === 0) return null
  return (
    <Box flexDirection="column">
      {errors.slice(0, 10).map((err) => <Text color="red">{err}</Text>)}
      {errors.length > 10 && <Text color="red">and {errors.length - 10} more</Text>}
    </Box>
  )
}

function notesInput($: any, ui: Ui, form: Form) {
  return (
    <ui.Input key="notes" label="Notes " placeholder="e.g. bad knees (leg day included)" value={form.notes}
      onInput={(v: string) => setNotes($, v)} onSubmit={(v: string) => setNotes($, v)} />
  )
}

function onboardingView($: any, ui: Ui, form: Form, hasCustom: boolean) {
  const { Box, Text, Button, Select, Input } = ui
  if (form.confirmGoal) {
    return (
      <Box flexDirection="column">
        <Text>Goal changed, bro. Keep your custom plan or switch to the premade plan for the new goal?</Text>
        <Box>
          <Button key="keep-plan" label="Keep my split" onPress={() => keepPlan($)} />
          <Button key="switch-premade" label="Go premade" onPress={() => usePremade($)} />
        </Box>
      </Box>
    )
  }
  const planOptions = [
    ...(hasCustom ? [{ value: 'keep', label: 'Keep my current split' }] : []),
    { value: 'premade', label: 'Premade plan for this goal (bro science approved)' },
    { value: 'custom', label: 'Design your own with Claude (custom program)' },
  ]
  return (
    <Box flexDirection="column">
      <Text bold>Set up your gains</Text>
      <Select key="goal" label="Goal " options={GOAL_OPTIONS} value={form.goal}
        onSelect={(v: string) => editForm($, () => ({ goal: v as Form['goal'] }))} />
      <Select key="level" label="Level " options={LEVEL_OPTIONS} value={form.level}
        onSelect={(v: string) => editForm($, () => ({ level: v as Form['level'] }))} />
      <Text>Limits (know your limits, bro)</Text>
      <Box>
        {LIMITS.map(({ limit, label }) => {
          const on = form.limits.includes(limit)
          return <Button key={`limit-${limit}`} label={`${on ? '☑' : '☐'} ${label}`}
            variant={on ? 'primary' : undefined} onPress={() => setLimit($, limit)} />
        })}
      </Box>
      {notesInput($, ui, form)}
      <Select key="pacing-mode" label="Pacing " options={PACING_OPTIONS} value={form.pacingMode}
        onSelect={(v: string) => setPacingMode($, v as Form['pacingMode'])} />
      <Input key="pacing-value" label={`${PACING_LABEL[form.pacingMode]} `} value={form.pacingText}
        onInput={(v: string) => setPacingText($, v)} onSubmit={(v: string) => setPacingText($, v)} />
      {form.pacingHint !== null && <Text dimColor>{form.pacingHint}</Text>}
      {NUMBER_INPUTS.map(({ field, key, label }) => (
        <Box key={`num-${key}`} flexDirection="column">
          <Input key={key} label={label} value={form.numberTexts[field]}
            placeholder={field === 'dailyCap' ? "blank = plan's target, bro" : undefined}
            onInput={(v: string) => setNumber($, field, v)} onSubmit={(v: string) => setNumber($, field, v)} />
          {form.numberHints[field] !== undefined && <Text dimColor>{form.numberHints[field]}</Text>}
        </Box>
      ))}
      <Select key="plan" label="Plan " options={planOptions} value={form.planChoice}
        onSelect={(v: string) => editForm($, () => ({ planChoice: v as Form['planChoice'] }))} />
      <Button key="continue" label="Let's go" variant="primary" onPress={() => continueOnboarding($)} />
      {errorsView(ui, form.errors)}
    </Box>
  )
}

function reviewView($: any, ui: Ui, form: Form) {
  const { Box, Text, Button } = ui
  const draft = form.draft
  if (draft === null) return <Text dimColor>Nothing to review, bro</Text>
  return (
    <Box flexDirection="column">
      <Text bold>Your program, bro</Text>
      {form.fellBack && <Text>{FELL_BACK}</Text>}
      {draft.exercises.map((x) => (
        <Box key={`row-${x.id}`}>
          <Text>{`${x.name} — ${x.base[form.level]}${x.unit === 'seconds' ? ' s' : ''}`}</Text>
          <Button key={`minus-${x.id}`} label="−" onPress={() => adjust($, x.id, -1)} />
          <Button key={`plus-${x.id}`} label="+" onPress={() => adjust($, x.id, 1)} />
          <Button key={`remove-${x.id}`} label="remove" onPress={() => removeExercise($, x.id)} />
        </Box>
      ))}
      <Text dimColor>Group weights (bro science)</Text>
      {GROUPS.map((g) => (
        <Box key={`weight-${g}`}>
          <Text>{`${g} weight ${draft.groupWeights[g] ?? 0}`}</Text>
          <Button key={`wminus-${g}`} label="−" onPress={() => adjustWeight($, g, -1)} />
          <Button key={`wplus-${g}`} label="+" onPress={() => adjustWeight($, g, 1)} />
        </Box>
      ))}
      {notesInput($, ui, form)}
      <Box>
        <Button key="accept" label="Send it" variant="primary" onPress={() => accept($)} />
        <Button key="regenerate" label="Reroll" onPress={() => design($)} />
        <Button key="premade" label="Use premade instead" onPress={() => usePremade($)} />
      </Box>
      {errorsView(ui, form.errors)}
    </Box>
  )
}
