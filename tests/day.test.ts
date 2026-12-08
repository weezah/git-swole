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
