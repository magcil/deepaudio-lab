import { describe, expect, it } from 'vitest'
import { formatBytes, formatDuration, formatLoss, formatPercent, formatRelative, initials } from './format'

describe('formatDuration', () => {
  it.each([
    [0, '0s'],
    [42, '42s'],
    [65, '1m 05s'],
    [3600, '1h 0m'],
    [3725, '1h 2m'],
    [-5, '0s'],
  ])('%i seconds -> %s', (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected)
  })
})

describe('formatBytes', () => {
  it.each([
    [null, '—'],
    [512, '512 B'],
    [2048, '2 KB'],
    [5 * 1_048_576, '5.0 MB'],
    [1_288_490_188, '1.2 GB'],
  ])('%s -> %s', (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected)
  })
})

describe('formatRelative', () => {
  const now = new Date('2026-12-12T12:00:00Z').getTime()
  const ago = (seconds: number) => new Date(now - seconds * 1000)

  it.each([
    [3, 'just now'],
    [30, '30s ago'],
    [5 * 60, '5m ago'],
    [3 * 3600, '3h ago'],
    [2 * 86_400, '2d ago'],
  ])('%i seconds ago -> %s', (seconds, expected) => {
    expect(formatRelative(ago(seconds), now)).toBe(expected)
  })

  it('falls back to a date after a week', () => {
    expect(formatRelative(ago(10 * 86_400), now)).not.toMatch(/ago/)
  })
})

describe('number formatting', () => {
  it('formats losses with 4 decimals and dashes for missing values', () => {
    expect(formatLoss(0.123456)).toBe('0.1235')
    expect(formatLoss(undefined)).toBe('—')
    expect(formatLoss(Number.NaN)).toBe('—')
  })

  it('formats ratios as percentages', () => {
    expect(formatPercent(0.8261)).toBe('82.6%')
    expect(formatPercent(null)).toBe('—')
  })
})

describe('initials', () => {
  it.each([
    ['chris.n', 'CN'],
    ['alice', 'AL'],
    ['mary-jane watson', 'MJ'],
    [undefined, '?'],
  ])('%s -> %s', (name, expected) => {
    expect(initials(name)).toBe(expected)
  })
})
