/**
 * Requirement: issue #1076 — live Presenter percent for 1/1 must be 100, not 99.
 */
import { describe, expect, it } from 'vitest'
import { votePercent } from '../../src/lib/vote-percent'

describe('votePercent', () => {
  it('returns 100 for a single unanimous vote (1/1)', () => {
    expect(votePercent(1, 1)).toBe(100)
  })

  it('returns 0 when there are no votes yet', () => {
    expect(votePercent(0, 0)).toBe(0)
    expect(votePercent(0, 5)).toBe(0)
  })

  it('rounds standard binary shares', () => {
    expect(votePercent(7, 10)).toBe(70)
    expect(votePercent(1, 3)).toBe(33)
    expect(votePercent(2, 3)).toBe(67)
  })
})
