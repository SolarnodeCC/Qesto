/**
 * Requirement: ADR-0074 promo cost ceiling + go-live AI hardening (#1011) —
 * every user-triggered AI route goes through the shared budget gate before
 * calling Workers AI.
 */
import { describe, expect, it, beforeEach, vi } from 'vitest'
import { enforceAiBudget, AI_BUDGET_WINDOWS } from '../../functions/api/lib/ai/ai-budget'
import { atomicRateLimitDual } from '../../functions/api/lib/atomic-rate-limit'
import { consumePromoAiRun } from '../../functions/api/lib/promo-ai-quota'
import type { Env } from '../../functions/api/types'

vi.mock('../../functions/api/lib/atomic-rate-limit', () => ({
  atomicRateLimitDual: vi.fn(),
}))

vi.mock('../../functions/api/lib/promo-ai-quota', () => ({
  consumePromoAiRun: vi.fn(),
}))

const rateLimitMock = vi.mocked(atomicRateLimitDual)
const promoQuotaMock = vi.mocked(consumePromoAiRun)

function context(env: Partial<Env> = {}) {
  return {
    env,
    get: vi.fn(() => 'trace_ai_budget_test'),
    json: vi.fn((body: unknown, status: number) => Response.json(body, { status })),
  } as unknown as Parameters<typeof enforceAiBudget>[0]
}

describe('enforceAiBudget', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    rateLimitMock.mockResolvedValue({
      allowed: true,
      backend: 'kv',
      limit: 20,
      periodSec: 3600,
      remaining: 19,
      resetAt: Date.now() + 3600_000,
      retryAfterSec: 3600,
    })
    promoQuotaMock.mockResolvedValue({ allowed: true, used: 1, limit: 25 })
  })

  it('checks the shared burst/sustained limiter before consuming promo quota', async () => {
    rateLimitMock.mockResolvedValueOnce({
      allowed: false,
      backend: 'kv',
      limit: AI_BUDGET_WINDOWS.wizard.max,
      periodSec: AI_BUDGET_WINDOWS.wizard.windowSeconds,
      remaining: 0,
      resetAt: Date.now() + 3600_000,
      retryAfterSec: 3600,
    })
    const c = context({ SESSIONS_KV: {} as KVNamespace })

    const response = await enforceAiBudget(c, 'user_1', 'wizard')

    expect(rateLimitMock).toHaveBeenCalledWith(c.env, {
      key: 'user_1',
      burst: 'ai_burst',
      sustained: { ...AI_BUDGET_WINDOWS.wizard, prefix: 'ai-budget:wizard' },
      profileLabel: 'ai_wizard',
    })
    expect(promoQuotaMock).not.toHaveBeenCalled()
    expect(response?.status).toBe(429)
    await expect(response?.json()).resolves.toMatchObject({
      ok: false,
      error: { code: 'rate_limited' },
      trace_id: 'trace_ai_budget_test',
    })
  })

  it('returns a canonical 429 when a metered AI generation exceeds the promo ceiling', async () => {
    promoQuotaMock.mockResolvedValueOnce({ allowed: false, used: 25, limit: 25 })
    const c = context({ SESSIONS_KV: {} as KVNamespace })

    const response = await enforceAiBudget(c, 'user_2', 'studio_generate')

    expect(promoQuotaMock).toHaveBeenCalledWith(c.env, c.env.SESSIONS_KV, 'user_2')
    expect(response?.status).toBe(429)
    await expect(response?.json()).resolves.toMatchObject({
      ok: false,
      error: {
        code: 'limit_exceeded',
        message: 'Free-access AI limit reached (25 AI runs this month). Resets on the 1st.',
      },
      trace_id: 'trace_ai_budget_test',
    })
  })

  it('does not spend monthly promo quota on retrieval-style AI helpers', async () => {
    const c = context({ SESSIONS_KV: {} as KVNamespace })

    const response = await enforceAiBudget(c, 'user_3', 'coaching_similar')

    expect(response).toBeNull()
    expect(rateLimitMock).toHaveBeenCalledWith(c.env, {
      key: 'user_3',
      burst: 'ai_burst',
      sustained: { ...AI_BUDGET_WINDOWS.coaching_similar, prefix: 'ai-budget:coaching_similar' },
      profileLabel: 'ai_coaching_similar',
    })
    expect(promoQuotaMock).not.toHaveBeenCalled()
  })
})
