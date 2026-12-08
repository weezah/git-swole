import { dayKey } from '../core/day'
import { capFor } from '../core/pacing'
import { dayReport, historyMarkdown, reportSince } from '../ui/text'
import { done, drinkWater, pause, resume, rollover, skip, snooze } from './actions'
import type { Ctx } from './actions'
import { buildSnapshot, failure, getStorage, makeCtx, nowOf, safeRefresh } from './session'
import { startOnboarding } from './onboarding'
import type { Dollar } from './session'

export const SUBCOMMANDS = ['today', 'history', 'water', 'pause', 'resume', 'setup', 'config', 'done', 'skip', 'snooze'] as const

export const COMMAND = {
  name: 'workout',
  description: 'Workout breaks: today, history, pause, resume, setup, config, done, skip, snooze, water',
  argumentHint: `[${SUBCOMMANDS.join('|')}]`,
}

export type CommandResult = { text: string; openPane?: boolean }

const USAGE = [
  'Usage: /workout <subcommand>',
  '  today        today\'s summary',
  '  history [N]  last N days (default 7, max 90)',
  '  water        log a glass of water',
  '  pause        pause for the rest of today',
  '  resume       resume after a pause',
  '  setup        open setup in the Workout pane',
  '  config       show the config file and its values',
  '  done         mark the current set done',
  '  skip         skip the current set',
  '  snooze       snooze the current set',
].join('\n')

const label = (amount: number, unit: string) => `${amount}${unit === 'seconds' ? ' s' : ''}`

/** Runs one /workout subcommand. Never throws: failures become a one-line reply. */
export async function runCommand($: Dollar, rawArgs: string): Promise<CommandResult> {
  try {
    const parts = rawArgs.trim().toLowerCase().split(/\s+/).filter((p) => p !== '')
    const sub = parts[0] ?? 'today'
    switch (sub) {
      case 'today': return { text: await todayText($) }
      case 'history': return { text: await historyText($, parts[1]) }
      case 'done': case 'skip': case 'snooze': return { text: await resolvePending($, sub) }
      case 'water': return { text: await water($) }
      case 'pause': await actAndRefresh($, pause); return { text: 'Paused for the rest of today' }
      case 'resume': await actAndRefresh($, resume); return { text: 'Resumed' }
      case 'setup':
        await startOnboarding($)
        return { text: 'Opening setup in the Workout pane', openPane: true }
      case 'config': return { text: await configText($) }
      default: return { text: USAGE }
    }
  } catch (err) {
    return { text: failure(err) }
  }
}

async function actAndRefresh($: Dollar, fn: (ctx: Ctx) => Promise<unknown>): Promise<Ctx> {
  const { ctx } = await makeCtx($)
  await rollover(ctx)
  await fn(ctx)
  await safeRefresh($)
  return ctx
}

async function todayText($: Dollar): Promise<string> {
  const st = await getStorage($)
  const snap = await buildSnapshot(st, await nowOf($))
  const today = dayKey(await nowOf($), snap.config.dayStartsAtHour)
  const events = await st.readHistory(reportSince(today))
  return dayReport(events, today, today, snap.streak, snap)
}

async function historyText($: Dollar, arg: string | undefined): Promise<string> {
  const n = Number.parseInt(arg ?? '', 10)
  const days = Number.isFinite(n) ? Math.min(90, Math.max(1, n)) : 7
  const { ctx } = await makeCtx($)
  await rollover(ctx) // loads are lenient; this strict read makes a broken disk an error, not an empty list
  const today = dayKey(ctx.now, ctx.config.dayStartsAtHour)
  const events = await ctx.storage.readHistory(dayKey(ctx.now - (days - 1) * 86_400_000, ctx.config.dayStartsAtHour))
  return historyMarkdown(events, today, days, capFor(ctx.config, ctx.plan), ctx.config.streakThreshold)
}

async function resolvePending($: Dollar, sub: 'done' | 'skip' | 'snooze'): Promise<string> {
  const { ctx } = await makeCtx($)
  await rollover(ctx)
  const p = (await ctx.storage.loadState(ctx.config)).pending
  if (p === null) return 'Nothing pending'
  const snoozed = p.snoozedUntil !== null && p.snoozedUntil > ctx.now
  if (snoozed) return sub === 'snooze' ? 'Already snoozed' : 'Nothing pending'
  const name = ctx.plan.exercises.find((x) => x.id === p.exerciseId)?.name ?? p.exerciseId
  const act = sub === 'done' ? done : sub === 'skip' ? skip : snooze
  const ok = await act(ctx, p.exerciseId)
  await safeRefresh($)
  if (!ok) return 'Nothing pending'
  if (sub === 'done') return `✓ ${label(p.amount, p.unit)} ${name} done`
  if (sub === 'skip') return `Skipped ${name}`
  return `Snoozed ${name} for ${ctx.config.snoozeMinutes} min`
}

async function water($: Dollar): Promise<string> {
  const ctx = await actAndRefresh($, drinkWater)
  const s = await ctx.storage.loadState(ctx.config)
  return `💧 ${s.water.count} / ${ctx.config.water.target}`
}

async function configText($: Dollar): Promise<string> {
  const { ctx } = await makeCtx($)
  await rollover(ctx) // see historyText
  const st = ctx.storage
  const config = ctx.config
  return [
    `Config file: ${st.dir}/config.json`,
    '',
    '```json',
    JSON.stringify(config, null, 2),
    '```',
    '',
    'Edit the file — changes apply on your next prompt.',
    '- goal, level or limits: a premade plan is rebuilt to match; a level change resets progression.',
    "- a custom plan keeps its exercises and uses your level; if it doesn't fit your limits you'll see a notice (run /workout setup).",
  ].join('\n')
}
