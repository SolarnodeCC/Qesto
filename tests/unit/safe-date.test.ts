/**
 * Requirement: issue #1056 — /dashboard must not throw on null/invalid
 * session `created_at` (RangeError from `toISOString()`).
 */
import { describe, expect, it } from 'vitest'
import {
  formatSessionDate,
  relativeSessionTime,
  sessionDateTimeAttr,
} from '../../src/lib/safe-date'

describe('safe-date helpers', () => {
  it('formatSessionDate returns em dash for nullish / invalid', () => {
    expect(formatSessionDate(null)).toBe('—')
    expect(formatSessionDate(undefined)).toBe('—')
    expect(formatSessionDate('')).toBe('—')
    expect(formatSessionDate('not-a-date')).toBe('—')
  })

  it('formatSessionDate formats a valid epoch without throwing', () => {
    const label = formatSessionDate(1_700_000_000_000, 'en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
    expect(label).not.toBe('—')
    expect(label.length).toBeGreaterThan(0)
  })

  it('sessionDateTimeAttr returns undefined for bad values and ISO for good ones', () => {
    expect(sessionDateTimeAttr(undefined)).toBeUndefined()
    expect(sessionDateTimeAttr(null)).toBeUndefined()
    expect(sessionDateTimeAttr(Number.NaN)).toBeUndefined()
    expect(sessionDateTimeAttr(1_700_000_000_000)).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it('relativeSessionTime never throws on nullish', () => {
    expect(relativeSessionTime(undefined)).toBe('—')
    expect(relativeSessionTime(Date.now())).toBe('just now')
  })
})
