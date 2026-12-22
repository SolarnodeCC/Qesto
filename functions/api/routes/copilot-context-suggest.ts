/**
 * Copilot suggestion routes (COPILOT-02 / COPILOT-07, ADR-0046).
 * Extracted from copilot-context.ts (#687).
 * Auth: parent `mountCopilotContextRoutes` applies authMiddleware before these routes.
 */
import type { Hono } from 'hono'
import { validateBody } from '../lib/request-validation'
import { notifyEmbedOfCopilotChange } from '../lib/copilot-live-context'
import {
  buildSuggestMessages,
  parseSuggestions,
  fallbackSuggestions,
  buildSuggestionResponse,
  COPILOT_MODEL,
} from '../lib/copilot-suggest'
import { auditAgentAction } from '../lib/agent-audit'
import { featureAllowed } from '../lib/entitlements'
import { writeEvent } from '../lib/observability'
import { enforceAiBudget } from '../lib/ai/ai-budget'
import { logBestEffort } from '../lib/log'
import { CircuitBreakers } from '../lib/resilience/circuit-breaker'
import { runAI } from '../lib/ai/ai-gateway'
import type { Env } from '../types'
import { AcceptSuggestionSchema, loadLiveContext, type Vars } from './copilot-context-helpers'

export function mountCopilotSuggestRoutes(app: Hono<{ Bindings: Env; Variables: Vars }>) {
  // COPILOT-02 — structured suggestion engine grounded in the live snapshot (ADR-0046).
  app.post('/sessions/:sessionId/suggest', async (c) => {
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
    const context = r.context

    // Nothing to read the room from until the session is live. The empty payload
    // still carries provenance (AI-464) + prompt version (AI-463) for trace parity.
    if (!context.isLive) {
      return c.json({
        ok: true,
        data: buildSuggestionResponse([], 'none'),
        trace_id: c.get('trace_id'),
      })
    }

    const suggestBudget = await enforceAiBudget(c, c.get('user').sub, 'copilot_suggest')
    if (suggestBudget) return suggestBudget

    const ai = c.env.AI
    let actions = null
    if (ai) {
      try {
        // ADR-0046: copilot inference runs off the DO hot path, behind the AI circuit breaker.
        const text = await CircuitBreakers.ai.execute(
          async () => {
            const result = (await runAI(c.env, COPILOT_MODEL, { messages: buildSuggestMessages(context) })) as { response?: string }
            return result?.response ?? ''
          },
          () => '',
        )
        actions = text ? parseSuggestions(text) : null
      } catch (err) {
        // Non-fatal: deterministic fallback suggestions are served instead.
        logBestEffort(err, {
          traceId: c.get('trace_id') ?? 'unknown',
          route: 'copilot.suggest',
          operation: 'ai.run',
          reason: 'copilot_suggest_ai_failed_fallback',
        })
        actions = null
      }
    }

    const suggestions = actions ?? fallbackSuggestions(context)
    const sessionRow = await c.env.DB.prepare(`SELECT team_id FROM sessions WHERE id = ?1`)
      .bind(c.req.param('sessionId'))
      .first<{ team_id: string | null }>()
    writeEvent(c.env.METRICS_AE, {
      name: 'copilot.suggestion_emitted',
      userId: c.get('user').sub,
      sessionId: c.req.param('sessionId'),
      teamId: sessionRow?.team_id ?? undefined,
      plan: c.get('plan'),
      count: suggestions.length,
      detail: actions ? 'ai' : 'fallback',
      traceId: c.get('trace_id'),
    })
    // AI-463/464: stamp provenance ('ai' | 'fallback') + prompt version on the payload.
    return c.json({
      ok: true,
      data: buildSuggestionResponse(suggestions, actions ? 'ai' : 'fallback'),
      trace_id: c.get('trace_id'),
    })
  })

  // COPILOT-07 — record presenter acceptance (emitted before add_question inject).
  app.post('/sessions/:sessionId/suggest/accept', async (c) => {
    if (!featureAllowed(c.get('planQuotas'), 'liveCopilot')) {
      return c.json(
        { ok: false, error: { code: 'upgrade_required', message: 'Copilot requires paid plan' }, trace_id: c.get('trace_id') },
        403,
      )
    }
    const sessionId = c.req.param('sessionId')
    const userId = c.get('user').sub
    const parsed = await validateBody(c, AcceptSuggestionSchema)
    if ('error' in parsed) return parsed.error

    const session = await c.env.DB.prepare(`SELECT id, owner_id, team_id FROM sessions WHERE id = ?1`)
      .bind(sessionId)
      .first<{ id: string; owner_id: string; team_id: string | null }>()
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

    writeEvent(c.env.METRICS_AE, {
      name: 'copilot.suggestion_accepted',
      userId,
      sessionId,
      teamId: session.team_id ?? undefined,
      plan: c.get('plan'),
      detail: parsed.data.kind,
      traceId: c.get('trace_id'),
    })

    // AI-461 — agent action transparency: record the accepted, session-mutating AI
    // action in the audit log with sanitised tool args + `[AI-Generated]` provenance.
    await auditAgentAction(c, {
      action: 'agent.action.suggestion_accepted',
      sessionId,
      agentId: 'facilitation-copilot',
      toolName: 'accept_suggestion',
      toolArgs: parsed.data.kind ? { kind: parsed.data.kind } : {},
      outcome: 'success',
    })

    // AI-462 — copilot ↔ embed handoff: an accepted suggestion changes the active
    // question / session state. If a live embed widget exists, set the short-TTL KV
    // flag so its next state poll learns immediately (no new DO / WS path).
    const copilotChangedEmbed = await notifyEmbedOfCopilotChange(c.env, sessionId)

    return c.json({
      ok: true,
      data: { accepted: true, embedNotified: copilotChangedEmbed, source: 'ai' },
      trace_id: c.get('trace_id'),
    })
  })

}
