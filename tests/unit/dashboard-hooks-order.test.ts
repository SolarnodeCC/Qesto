/**
 * Requirement: issue #1056 — /dashboard Rules of Hooks crash.
 * Dashboard used to call useMemo after an auth early-return. When /api/auth/me
 * flipped loading → authenticated, React threw "Rendered more hooks than during
 * the previous render". Assert both useMemos appear before auth early-returns.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('Dashboard hooks order (#1056)', () => {
  const src = readFileSync('src/pages/Dashboard.tsx', 'utf8')

  it('declares wizardInitialTemplate and metrics useMemos before auth early-returns', () => {
    const wizardIdx = src.indexOf('const wizardInitialTemplate = useMemo')
    const metricsIdx = src.indexOf('const metrics = useMemo')
    const loadingIdx = src.indexOf("if (auth.status === 'loading')")
    const anonymousIdx = src.indexOf("if (auth.status === 'anonymous')")

    expect(wizardIdx).toBeGreaterThan(-1)
    expect(metricsIdx).toBeGreaterThan(-1)
    expect(loadingIdx).toBeGreaterThan(-1)
    expect(anonymousIdx).toBeGreaterThan(-1)

    expect(wizardIdx).toBeLessThan(loadingIdx)
    expect(metricsIdx).toBeLessThan(loadingIdx)
    expect(wizardIdx).toBeLessThan(anonymousIdx)
    expect(metricsIdx).toBeLessThan(anonymousIdx)
  })
})
