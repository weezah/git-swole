import type { Register } from 'claude-code'
import { startSession } from '../src/app/session'
import { cancelLongTask, handlePrompt } from '../src/app/triggers'
import { Pane } from '../src/ui/pane'

const PANE = 'workout'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    void $.ui.open({ id: PANE, title: 'Workout' }).catch(() => undefined)
    void startSession($) // not awaited: the history scan must not delay next(e)
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    void handlePrompt($).catch(() => undefined) // not awaited: never delays or alters the prompt
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    cancelLongTask()
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => Pane($, e))
}
