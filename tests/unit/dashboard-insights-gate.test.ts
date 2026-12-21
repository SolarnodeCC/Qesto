/**
 * Requirement: issue #1075 — Dashboard must gate insightsAI before any
 * /insights fetch and before showing the AI recap card.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('Dashboard insightsAI gate (#1075)', () => {
  const src = readFileSync('src/pages/Dashboard.tsx', 'utf8')

  it('waits for authenticated auth + loaded quota before enabling insights', () => {
    expect(src).toContain("auth.status === 'authenticated'")
    expect(src).toContain('!quotaLoading')
    expect(src).toContain('quotaData !== null')
    expect(src).toContain('features_unlocked.insightsAI === true')
    expect(src).toContain('canInsightsAI && (activeSection === \'insights\' || activeSection === \'home\')')
  })

  it('passes showAiRecap={canInsightsAI} so free plan hides Latest AI recap', () => {
    expect(src).toContain('showAiRecap={canInsightsAI}')
  })

  it('forces planGated when insightsAI is unavailable', () => {
    expect(src).toContain('const planGated = !canInsightsAI || insightsPlanGated')
  })
})
