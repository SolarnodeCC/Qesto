/**
 * AI-401–AI-404 — copilot context bundle API (S71).
 */
import { Hono } from 'hono'
import { errorResponse } from '../lib/error-handler'
import { authMiddleware } from '../middleware/auth'
import { planMiddleware } from '../middleware/plan'
import { validateBody } from '../lib/request-validation'
import {
  CopilotContextSchema,
  buildCopilotContext,
  copilotContextKvKey,
} from '../lib/copilot-context'
import { readKvJson, writeKvJson } from '../lib/kv'
import {
  appendTurn,
  copilotThreadKvKey,
  CopilotThreadSchema,
  type CopilotThread,
  type CopilotTurn,
} from '../lib/copilot-multiturn'
import { draftPollFromIntent } from '../lib/copilot-draft-poll'
import { WizardAIError, WizardValidationError } from '../lib/ai-wizard'
import { CircuitBreakers } from '../lib/resilience/circuit-breaker'
import { featureAllowed } from '../lib/entitlements'
import { sanitizeError } from '../lib/error-handler'
import { writeEvent } from '../lib/observability'
import { enforceAiBudget } from '../lib/ai/ai-budget'
import { sessionOwnedBy } from '../lib/session-repository'
import { logBestEffort } from '../lib/log'
import type { Env } from '../types'
import { sanitizeAIGatewayRequest, assertSanitizedAIGatewayRequest } from '../lib/ai/prompt-sanitize'
import { runAI } from '../lib/ai/ai-gateway'
import { COPILOT_CONTEXT_TTL_SECONDS, COPILOT_THREAD_TTL_SECONDS } from '../lib/constants'
import type { ParentApp } from './parent-app'
import { AI_MODELS } from '../lib/ai/models'
import {
  DraftPollBodySchema,
  TurnBodySchema,
  ValidateBodySchema,
  loadLiveContext,
  type Vars,
} from './copilot-context-helpers'
import { mountCopilotPlanRoutes } from './copilot-context-plan'
import { mountCopilotSuggestRoutes } from './copilot-context-suggest'

export function mountCopilotContextRoutes(parent: ParentApp) {
  const app = new Hono<{ Bindings: Env; Variables: Vars }>()
  app.use('*', authMiddleware)
  app.use('*', planMiddleware)

  app.get('/sessions/:sessionId', async (c) => {
    const sessionId = c.req.param('sessionId')
    const userId = c.get('user').sub

    const session = await c.env.DB.prepare(
      `SELECT id, title, status, anonymity, owner_id FROM sessions WHERE id = ?1`,
    )
      .bind(sessionId)
      .first<{ id: string; title: string; status: string; anonymity: string; owner_id: string }>()

    if (!session) {
      return c.json(
        { ok: false, error: { code: 'not_found', message: 'Session not found' }, trace_id: c.get('trace_id') },
        404,
      )
    }
    if (session.owner_id !== userId) {
      return c.json(
        { ok: false, error: { code: 'forbidden', message: 'Not session owner' }, trace_id: c.get('trace_id') },
        403,
      )
    }

    const cached =
      c.env.SESSIONS_KV ? await readKvJson<ReturnType<typeof buildCopilotContext>>(c.env.SESSIONS_KV, copilotContextKvKey(sessionId)) : null
    if (cached) {
      return c.json({ ok: true, data: { context: cached, source: 'cache' }, trace_id: c.get('trace_id') })
    }

    const qCount = await c.env.DB.prepare(`SELECT COUNT(*) as n FROM questions WHERE session_id = ?1`)
      .bind(sessionId)
      .first<{ n: number }>()

    const locale = c.req.header('accept-language')?.split(',')[0]?.slice(0, 10)
    const context = buildCopilotContext({
      sessionId,
      sessionTitle: session.title,
      status: session.status as 'draft' | 'energizing' | 'live' | 'closed' | 'archived',
      anonymity: session.anonymity as 'full' | 'partial' | 'none' | 'zero_knowledge',
      questionCount: qCount?.n ?? 0,
      ...(locale ? { locale } : {}),
    })

    if (c.env.SESSIONS_KV) {
      await writeKvJson(c.env.SESSIONS_KV, copilotContextKvKey(sessionId), context, { expirationTtl: COPILOT_CONTEXT_TTL_SECONDS })
    }

    return c.json({ ok: true, data: { context, source: 'built' }, trace_id: c.get('trace_id') })
  })

  app.post('/sessions/:sessionId/turn', async (c) => {
    const sessionId = c.req.param('sessionId')
    if (!featureAllowed(c.get('planQuotas'), 'liveCopilot')) {
      return c.json(
        { ok: false, error: { code: 'upgrade_required', message: 'Copilot requires paid plan' }, trace_id: c.get('trace_id') },
        403,
      )
    }
    const parsed = await validateBody(c, TurnBodySchema)
    if ('error' in parsed) return parsed.error
    if (!c.env.SESSIONS_KV) {
      return errorResponse(c, 503, 'kv_unavailable', 'SESSIONS_KV required')
    }
    // The thread is keyed by session id alone, so without this check any paid
    // user could read another tenant's copilot thread and plant turns that are
    // replayed into the owner's next model call (stored prompt injection).
    const userId = c.get('user').sub
    // 404 for both "missing" and "not yours" so session ids can't be probed.
    if (!(await sessionOwnedBy(c.env.DB, sessionId, userId))) {
      return errorResponse(c, 404, 'not_found', 'Session not found')
    }
    const overBudget = await enforceAiBudget(c, userId, 'copilot_turn')
    if (overBudget) return overBudget

    const key = copilotThreadKvKey(sessionId)
    const existing = await readKvJson<CopilotThread>(c.env.SESSIONS_KV, key)
    let thread =
      existing ??
      CopilotThreadSchema.parse({ sessionId, turns: [], updatedAt: Date.now() })
    const userTurn: CopilotTurn = { role: 'user', content: parsed.data.message, at: Date.now() }
    thread = appendTurn(thread, userTurn)

    let assistantText =
      'Consider summarizing participant themes before closing, and ask one follow-up open question.'
    if (c.env.AI) {
      try {
        const aiInput = sanitizeAIGatewayRequest({
          model: AI_MODELS.LLAMA_70B,
          messages: [
            { role: 'system', content: 'You are a facilitation copilot. Be concise and emotion-safe.' },
            ...thread.turns.map((t) => ({ role: t.role, content: t.content })),
          ],
        })
        assertSanitizedAIGatewayRequest(aiInput)
        const result = (await runAI(c.env, aiInput.model, {
          messages: aiInput.messages ?? [],
          max_tokens: 400,
        })) as { response?: string }
        if (result?.response?.trim()) assistantText = result.response.trim().slice(0, 2000)
      } catch (err) {
        // Non-fatal: the presenter gets the canned facilitation hint instead.
        logBestEffort(err, {
          traceId: c.get('trace_id') ?? 'unknown',
          route: 'copilot.turn',
          operation: 'ai.run',
          reason: 'copilot_turn_ai_failed_fallback_text',
        })
      }
    }
    const assistantTurn: CopilotTurn = { role: 'assistant', content: assistantText, at: Date.now() }
    thread = appendTurn(thread, assistantTurn)
    await writeKvJson(c.env.SESSIONS_KV, key, thread, { expirationTtl: COPILOT_THREAD_TTL_SECONDS })
    return c.json({ ok: true, data: { thread, latest: assistantTurn }, trace_id: c.get('trace_id') })
  })

  // COPILOT-03 — draft a poll from a one-line intent (ADR-0046).
  app.post('/sessions/:sessionId/draft-poll', async (c) => {
    const sessionId = c.req.param('sessionId')
    const userId = c.get('user').sub

    // Plan gate — copilot is paid-only (liveCopilot entitlement, ADR-0046 / COPILOT-09).
    if (!featureAllowed(c.get('planQuotas'), 'liveCopilot')) {
      return c.json(
        { ok: false, error: { code: 'upgrade_required', message: 'Copilot requires paid plan' }, trace_id: c.get('trace_id') },
        403,
      )
    }

    const parsed = await validateBody(c, DraftPollBodySchema)
    if ('error' in parsed) return parsed.error

    const session = await c.env.DB.prepare(`SELECT id, title, owner_id FROM sessions WHERE id = ?1`)
      .bind(sessionId)
      .first<{ id: string; title: string; owner_id: string }>()

    if (!session) {
      return c.json(
        { ok: false, error: { code: 'not_found', message: 'Session not found' }, trace_id: c.get('trace_id') },
        404,
      )
    }
    if (session.owner_id !== userId) {
      return c.json(
        { ok: false, error: { code: 'forbidden', message: 'Not session owner' }, trace_id: c.get('trace_id') },
        403,
      )
    }

    const ai = c.env.AI
    if (!ai) {
      return c.json(
        { ok: false, error: { code: 'ai_unavailable', message: 'AI binding required' }, trace_id: c.get('trace_id') },
        503,
      )
    }
    const draftBudget = await enforceAiBudget(c, userId, 'copilot_draft_poll')
    if (draftBudget) return draftBudget

    const locale = c.req.header('accept-language')?.split(',')[0]?.slice(0, 10)
    const draftParams = {
      sessionTitle: session.title,
      intent: parsed.data.intent,
      ...(parsed.data.focusArea ? { focusArea: parsed.data.focusArea } : {}),
      ...(parsed.data.language ? { language: parsed.data.language } : locale ? { language: locale } : {}),
    }

    try {
      // ADR-0046: copilot AI calls run off the DO hot path, behind the AI circuit breaker.
      const result = await CircuitBreakers.ai.execute(
        () => draftPollFromIntent(ai, draftParams),
        () => null,
      )
      if (!result || !result.draft) {
        // Breaker open or empty generation — graceful "no draft right now".
        return c.json({
          ok: true,
          data: { draft: null, alternatives: [], confidence: 0, source: 'unavailable' },
          trace_id: c.get('trace_id'),
        })
      }
      if (result.draft) {
        const sessionRow = await c.env.DB.prepare(`SELECT team_id FROM sessions WHERE id = ?1`)
          .bind(sessionId)
          .first<{ team_id: string | null }>()
        writeEvent(c.env.METRICS_AE, {
          name: 'copilot.poll_drafted',
          userId,
          sessionId,
          teamId: sessionRow?.team_id ?? undefined,
          plan: c.get('plan'),
          traceId: c.get('trace_id'),
        })
      }
      return c.json({ ok: true, data: result, trace_id: c.get('trace_id') })
    } catch (err) {
      if (err instanceof WizardValidationError) {
        return c.json(
          { ok: false, error: { code: 'ai_output_invalid', message: 'AI returned an output that failed validation' }, trace_id: c.get('trace_id') },
          502,
        )
      }
      if (err instanceof WizardAIError) {
        const sanitized = sanitizeError(err, c.env.ENV, 500)
        return c.json({ ok: false, error: { ...sanitized, code: 'ai_failed' }, trace_id: c.get('trace_id') }, 500)
      }
      throw err
    }
  })

  // COPILOT-01 — live-context snapshot read from the DO (ADR-0046).
  app.get('/sessions/:sessionId/live-context', async (c) => {
    if (!featureAllowed(c.get('planQuotas'), 'liveCopilot')) {
      return c.json(
        { ok: false, error: { code: 'upgrade_required', message: 'Copilot requires paid plan' }, trace_id: c.get('trace_id') },
        403,
      )
    }
    const r = await loadLiveContext(c.env, c.req.param('sessionId'), c.get('user').sub)
    if (!r.ok) {
      return c.json({ ok: false, error: { code: r.code, message: r.message }, trace_id: c.get('trace_id') }, r.status)
    }
    return c.json({ ok: true, data: { context: r.context }, trace_id: c.get('trace_id') })
  })


  mountCopilotPlanRoutes(app)
  mountCopilotSuggestRoutes(app)

  app.get('/edge/status', (c) =>
    c.json({
      ok: true,
      data: {
        mode: 'workers_ai_edge',
        inference: 'on-device-colo',
        multiturn: true,
        emotionSafe: true,
      },
      trace_id: c.get('trace_id'),
    }),
  )

  app.post('/validate', async (c) => {
    const parsed = await validateBody(c, ValidateBodySchema)
    if ('error' in parsed) return parsed.error
    const result = CopilotContextSchema.safeParse(parsed.data.context)
    if (!result.success) {
      return c.json(
        {
          ok: false,
          error: { code: 'invalid_context', message: result.error.message },
          trace_id: c.get('trace_id'),
        },
        400,
      )
    }
    return c.json({ ok: true, data: { valid: true, context: result.data }, trace_id: c.get('trace_id') })
  })

  parent.route('/api/agent/copilot', app)
}
