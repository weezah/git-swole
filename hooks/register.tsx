import type { Register } from 'claude-code'
import { COMMAND, runCommand } from '../src/app/commands'
import { startSession } from '../src/app/session'
import { onboardIfFirstRun } from '../src/app/onboarding'
import { cancelLongTask, handlePrompt } from '../src/app/triggers'
import { Pane } from '../src/ui/pane'
import { PANE_TITLE } from '../src/ui/copy'

const PANE = 'workout'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    void $.command.register(COMMAND).catch(() => undefined)
    void $.ui.open({ id: PANE, title: PANE_TITLE }).catch(() => undefined)
    // not awaited: the history scan must not delay next(e). First run then opens onboarding.
    void startSession($).then(() => onboardIfFirstRun($))
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    // Slash commands are not prompts, and a prompt delivered into a running turn (turnId set)
    // is not a new one: neither counts for pacing nor touches the timer.
    if (e.command === undefined && e.turnId === undefined) {
      void handlePrompt($).catch(() => undefined) // not awaited: never delays or alters the prompt
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) cancelLongTask() // a subagent's end is not the main turn's
    return next(e)
  })

  on('command.run', { command: 'swole' }, async ($, e) => {
    const r = await runCommand($, e.args)
    if (r.openPane === true) await $.ui.open({ id: PANE, title: PANE_TITLE }).catch(() => undefined)
    return { text: r.text }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => Pane($, e))
}
