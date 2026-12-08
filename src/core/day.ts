const pad = (n: number): string => String(n).padStart(2, '0')

/** Local YYYY-MM-DD of the workout day that `now` falls in. */
export function dayKey(now: number, dayStartsAtHour: number): string {
  const d = new Date(now - dayStartsAtHour * 3_600_000)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Epoch ms of the local start of workout day `day` (YYYY-MM-DD). */
export function dayStart(day: string, dayStartsAtHour: number): number {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number)
  return new Date(y, m - 1, d, dayStartsAtHour, 0, 0, 0).getTime()
}
