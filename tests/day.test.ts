import { test, expect } from 'claude-code/testing'
import { dayKey, dayStart } from '../src/core/day'

test('dayKey before the day-start hour belongs to the previous day', () => {
  expect(dayKey(new Date(2026, 11, 8, 3, 59).getTime(), 4)).toBe('2026-12-07')
})

test('dayKey at the day-start hour begins the new day', () => {
  expect(dayKey(new Date(2026, 11, 8, 4, 0).getTime(), 4)).toBe('2026-12-08')
})

test('dayStart is the epoch ms of the day-start hour', () => {
  expect(dayStart('2026-12-08', 4)).toBe(new Date(2026, 11, 8, 4, 0).getTime())
})

test('dayKey with dayStartsAtHour = 0 is the plain calendar day', () => {
  expect(dayKey(new Date(2026, 11, 8, 0, 0).getTime(), 0)).toBe('2026-12-08')
  expect(dayKey(new Date(2026, 11, 7, 23, 59).getTime(), 0)).toBe('2026-12-07')
})

test('dayKey rolls back across the year boundary', () => {
  expect(dayKey(new Date(2027, 0, 1, 3, 59).getTime(), 4)).toBe('2026-12-31')
  expect(dayKey(new Date(2027, 0, 1, 4, 0).getTime(), 4)).toBe('2027-01-01')
})

test('dayStart and dayKey round-trip', () => {
  for (const day of ['2026-12-08', '2027-01-01', '2026-03-01']) {
    for (const h of [0, 4, 12]) {
      expect(dayKey(dayStart(day, h), h)).toBe(day)
    }
  }
})

// Holds in whatever local zone runs the test; exercises DST transitions where the zone has them.
test('dayKey is exact on DST transition days for every start hour', () => {
  const prev = (day: string): string => {
    const [y = 0, m = 1, d = 1] = day.split('-').map(Number)
    const p = new Date(y, m - 1, d - 1)
    return `${p.getFullYear()}-${String(p.getMonth() + 1).padStart(2, '0')}-${String(p.getDate()).padStart(2, '0')}`
  }
  for (const day of ['2026-03-08', '2026-03-29', '2026-10-25', '2026-11-01']) {
    for (let h = 0; h < 24; h++) {
      expect(dayKey(dayStart(day, h), h)).toBe(day)
      expect(dayKey(dayStart(day, h) - 1, h)).toBe(prev(day))
    }
  }
})
