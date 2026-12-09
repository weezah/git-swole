import { dayKey } from '../core/day'
import { capFor } from '../core/pacing'
import { shiftDay } from '../core/stats'
import { dayReport, historyMarkdown, reportSince } from '../ui/text'
import { done, drinkWater, next, pause, resume, rollover, skip, snooze } from './actions'
import type { Ctx } from './actions'
import { buildSnapshot, failure, getStorage, makeCtx, nowOf, safeRefresh } from './session'
import { startOnboarding } from './onboarding'
import type { Dollar } from './session'

export const SUBCOMMANDS = ['today', 'history', 'water', 'pause', 'resume', 'setup', 'config', 'done', 'skip', 'snooze', 'next', 'show'] as const

export const COMMAND = {
  name: 'swole',
  description: 'Swole breaks, bro: today, history, pause, resume, setup, config, done, skip, snooze, next, show, water',
  argumentHint: `[${SUBCOMMANDS.join('|')}]`,
}

export type CommandResult = { text: string; openPane?: boolean }

const USAGE = [
  'Usage: /swole <subcommand>, bro',
  '  today        today\'s gains report',
  '  history [N]  last N days of gains (default 7, max 90)',
  '  water        log a glass of water (hydrate or diedrate)',
  '  pause        rest day: pause for the rest of today',
  '  resume       back to the grind after a pause',
  '  setup        open setup in the git-swole pane',
  '  config       show the config file and its values',
  '  done         mark the current set done (light weight)',
  '  skip         skip the current set (leg day energy)',
  '  snooze       snooze the current set (rest between sets)',
  '  next         give me another set now (ignores the timer and the daily cap)',
  '  show         open the git-swole pane',
].join('\n')

const label = (amount: number, unit: string) => `${amount}${unit === 'seconds' ? ' s' : ''}`

/** Runs one /swole subcommand. Never throws: failures become a one-line reply. */
export async function runCommand($: Dollar, rawArgs: string): Promise<CommandResult> {
  try {
    const parts = rawArgs.trim().toLowerCase().split(/\s+/).filter((p) => p !== '')
    const sub = parts[0] ?? 'today'
    switch (sub) {
      case 'today': return { text: await todayText($) }
      case 'history': return { text: await historyText($, parts[1]) }
      case 'done': case 'skip': case 'snooze': return { text: await resolvePending($, sub) }
      case 'next': return { text: await nextText($) }
      case 'water': return { text: await water($) }
      case 'pause': await actAndRefresh($, pause); return { text: 'Paused for the rest of today. Rest is when the gains happen, bro.' }
      case 'resume': await actAndRefresh($, resume); return { text: 'Resumed. Back to the grind, bro. We go again.' }
      case 'setup':
        await startOnboarding($)
        return { text: 'Opening setup in the git-swole pane. Time to program your split.', openPane: true }
      case 'show': return { text: 'Opening the git-swole pane. Do you even lift, bro?', openPane: true }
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
  const events = await st.readHistory(reportSince(today), { strict: true })
  return dayReport(events, today, today, snap.streak, snap)
}

async function historyText($: Dollar, arg: string | undefined): Promise<string> {
  const n = Number.parseInt(arg ?? '', 10)
  const days = Number.isFinite(n) ? Math.min(90, Math.max(1, n)) : 7
  const { ctx } = await makeCtx($)
  const today = dayKey(ctx.now, ctx.config.dayStartsAtHour)
  const events = await ctx.storage.readHistory(shiftDay(today, -(days - 1)), { strict: true })
  return historyMarkdown(events, today, days, capFor(ctx.config, ctx.plan), ctx.config.streakThreshold)
}

async function resolvePending($: Dollar, sub: 'done' | 'skip' | 'snooze'): Promise<string> {
  const { ctx } = await makeCtx($)
  await rollover(ctx)
  const p = (await ctx.storage.loadState(ctx.config)).pending
  if (p === null) return 'Nothing pending, bro. Go hydrate.'
  // done and skip also work on a snoozed set (finish it early); snooze does not stack.
  if (sub === 'snooze' && p.snoozedUntil !== null && p.snoozedUntil > ctx.now) return 'Already snoozed, bro. Rest between sets is a thing.'
  const name = ctx.plan.exercises.find((x) => x.id === p.exerciseId)?.name ?? p.exerciseId
  const act = sub === 'done' ? done : sub === 'skip' ? skip : snooze
  const ok = await act(ctx, p.exerciseId)
  await safeRefresh($)
  if (!ok) return 'Nothing pending, bro. Go hydrate.'
  if (sub === 'done') return `✓ ${label(p.amount, p.unit)} ${name} done. Light weight, baby!`
  if (sub === 'skip') return `Skipped ${name}. Skipping is a choice, bro. A weak one.`
  return `Snoozed ${name} for ${ctx.config.snoozeMinutes} min. Rest between sets, bro.`
}

async function nextText($: Dollar): Promise<string> {
  const { ctx } = await makeCtx($)
  const r = await next(ctx)
  await safeRefresh($)
  if (r.kind === 'none') return 'No exercises match your limits, bro. Run /swole setup.'
  const p = r.pending
  const pre = r.resumed ? 'Rest day cancelled. ' : ''
  const set = `${label(p.amount, p.unit)} ${ctx.plan.exercises.find((x) => x.id === p.exerciseId)?.name ?? p.exerciseId}`
  if (r.kind === 'pending') return `${pre}Finish what you started, bro: ${set} is still up. /swole done when it's done.`
  if (r.kind === 'unsnoozed') return `${pre}Rest over. ${set}, back on the bar. /swole done when it's done.`
  return `${pre}Insatiable. ${set}, bro. /swole done when it's done.`
}

async function water($: Dollar): Promise<string> {
  const ctx = await actAndRefresh($, drinkWater)
  const s = await ctx.storage.loadState(ctx.config)
  return `💧 ${s.water.count} / ${ctx.config.water.target}. Hydrate or diedrate, bro.`
}

async function configText($: Dollar): Promise<string> {
  const { ctx } = await makeCtx($)
  const st = ctx.storage
  const config = ctx.config
  return [
    `Config file: ${st.dir}/config.json`,
    '',
    '```json',
    JSON.stringify(config, null, 2),
    '```',
    '',
    'Edit the file — changes apply on your next prompt. No pain, no gain.',
    '- goal, level or limits: a premade plan is rebuilt to match; a level change resets progression.',
    "- a custom plan keeps its exercises and uses your level; if it doesn't fit your limits you'll see a notice (run /swole setup).",
  ].join('\n')
}
