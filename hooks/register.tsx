import type { Register } from 'claude-code'
import { refresh, startPolling } from '../src/app/session'
import { Pane } from '../src/ui/pane'

const PANE = 'workout'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await refresh($)
    void $.ui.open({ id: PANE, title: 'Workout' })
    await startPolling($)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => Pane($, e))
}
