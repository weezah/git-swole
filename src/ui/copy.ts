// Shared bro-speak phrases. One-off strings live next to the code that shows them.

/** Title of the pane (its internal id stays 'workout'). */
export const PANE_TITLE = 'git-swole'

/** The streak line of the daily summary. */
export function streakLine(days: number): string {
  if (days <= 0) return '🔥 No streak yet. Day one, baby. We go again.'
  if (days === 1) return '🔥 1-day streak. Everybody starts somewhere, bro.'
  return `🔥 ${days}-day streak. Unstoppable. Possibly unhinged.`
}
