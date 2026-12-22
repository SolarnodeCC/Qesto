/**
 * Copilot supervised plan routes (COPILOT-RUNTIME-01 / ADR-0056).
 * Extracted from copilot-context.ts (#687).
 * Auth: parent `mountCopilotContextRoutes` applies authMiddleware before these routes.
 */
import type { Hono } from 'hono'
import { errorResponse } from '../lib/error-handler'
import { validateBody } from '../lib/request-validation'
import { readKvJson, writeKvJson } from '../lib/kv'
import { auditAgentAction } from '../lib/agent-audit'
import {
  approvePlanStep,
  buildCopilotPlan,
  copilotPlanKvKey,
  CopilotPlanSchema,
  type CopilotPlan,
} from '../lib/copilot-plan'
import { validateL2PlanShape } from '../lib/agent-safety'
import { enforceCopilotSandbox } from '../lib/copilot-sandbox'
import { buildCheckpointBroadcast } from '../lib/copilot-checkpoint'
import { postDO } from './sessions/shared'
import { featureAllowed } from '../lib/entitlements'
import { writeEvent } from '../lib/observability'
import { COPILOT_PLAN_TTL_SECONDS } from '../lib/constants'
import type { Env } from '../types'
import { loadLiveContext, PlanStepActionSchema, type Vars } from './copilot-context-helpers'

export function mountCopilotPlanRoutes(app: Hono<{ Bindings: Env; Variables: Vars }>) {
  // COPILOT-RUNTIME-01 (ADR-0056) — supervised multi-step plan.
  app.post('/sessions/:sessionId/plan', async (c) => {
    if (!featureAllowed(c.get('planQuotas'), 'liveCopilot')) {
      return c.json(
        { ok: false, error: { code: 'upgrade_required', message: 'Copilot requires paid plan' }, trace_id: c.get('trace_id') },
        403,
      )
    }
    const sessionId = c.req.param('sessionId')
    const userId = c.get('user').sub
    const r = await loadLiveContext(c.env, sessionId, userId)
    if (!r.ok) {
      return c.json({ ok: false, error: { code: r.code, message: r.message }, trace_id: c.get('trace_id') }, r.status)
    }
    if (!c.env.SESSIONS_KV) {
      return errorResponse(c, 503, 'kv_unavailable', 'SESSIONS_KV required')
    }

    const plan = buildCopilotPlan(sessionId, r.context)
    const shapeErrors = validateL2PlanShape(plan.steps)
    if (shapeErrors.length > 0) {
      return c.json(
        { ok: false, error: { code: 'invalid_plan', message: shapeErrors.join(';') }, trace_id: c.get('trace_id') },
        400,
      )
    }

    await writeKvJson(c.env.SESSIONS_KV, copilotPlanKvKey(sessionId), plan, {
      expirationTtl: COPILOT_PLAN_TTL_SECONDS,
    })

    writeEvent(c.env.METRICS_AE, {
      name: 'copilot.plan_created',
      userId,
      sessionId,
      plan: c.get('plan'),
      count: plan.steps.length,
      traceId: c.get('trace_id'),
    })

    return c.json({ ok: true, data: { plan }, trace_id: c.get('trace_id') })
  })

  app.get('/sessions/:sessionId/plan', async (c) => {
    if (!featureAllowed(c.get('planQuotas'), 'liveCopilot')) {
      return c.json(
        { ok: false, error: { code: 'upgrade_required', message: 'Copilot requires paid plan' }, trace_id: c.get('trace_id') },
        403,
      )
    }
    const sessionId = c.req.param('sessionId')
    const userId = c.get('user').sub
    const session = await c.env.DB.prepare(`SELECT id, owner_id FROM sessions WHERE id = ?1`)
      .bind(sessionId)
      .first<{ id: string; owner_id: string }>()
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
    if (!c.env.SESSIONS_KV) {
      return c.json({ ok: true, data: { plan: null }, trace_id: c.get('trace_id') })
    }
    const plan = await readKvJson<CopilotPlan>(c.env.SESSIONS_KV, copilotPlanKvKey(sessionId))
    return c.json({ ok: true, data: { plan: plan ?? null }, trace_id: c.get('trace_id') })
  })

  app.patch('/sessions/:sessionId/plan/steps/:stepId', async (c) => {
    if (!featureAllowed(c.get('planQuotas'), 'liveCopilot')) {
      return c.json(
        { ok: false, error: { code: 'upgrade_required', message: 'Copilot requires paid plan' }, trace_id: c.get('trace_id') },
        403,
      )
    }
    const sessionId = c.req.param('sessionId')
    const stepId = c.req.param('stepId')
    const userId = c.get('user').sub
    const parsed = await validateBody(c, PlanStepActionSchema)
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
    if (!c.env.SESSIONS_KV) {
      return errorResponse(c, 503, 'kv_unavailable', 'SESSIONS_KV required')
    }

    const key = copilotPlanKvKey(sessionId)
    const existing = await readKvJson<CopilotPlan>(c.env.SESSIONS_KV, key)
    if (!existing) {
      return c.json(
        { ok: false, error: { code: 'plan_not_found', message: 'No active copilot plan' }, trace_id: c.get('trace_id') },
        404,
      )
    }
    const step = existing.steps.find((s) => s.id === stepId)
    if (!step) {
      return c.json(
        { ok: false, error: { code: 'step_not_found', message: 'Plan step not found' }, trace_id: c.get('trace_id') },
        404,
      )
    }

    const plan = approvePlanStep(existing, stepId, parsed.data.status)
    CopilotPlanSchema.parse(plan)
    await writeKvJson(c.env.SESSIONS_KV, key, plan, { expirationTtl: COPILOT_PLAN_TTL_SECONDS })

    await auditAgentAction(c, {
      action: 'agent.action.plan_step_reviewed',
      sessionId,
      agentId: 'facilitation-copilot',
      toolName: step.tool,
      toolArgs: { stepId, status: parsed.data.status },
      outcome: 'success',
    })

    writeEvent(c.env.METRICS_AE, {
      name: 'copilot.plan_step_reviewed',
      userId,
      sessionId,
      teamId: session.team_id ?? undefined,
      plan: c.get('plan'),
      detail: parsed.data.status,
      traceId: c.get('trace_id'),
    })

    // COPILOT-CHECKPOINT-01: broadcast to the room ONLY on explicit approval, and
    // only after the SEC-COPILOT-SANDBOX-01 gate passes (sandboxed tool, same
    // session, PII-safe output). Dismissed/pending steps never broadcast.
    let broadcast = false
    const approvedStep = plan.steps.find((s) => s.id === stepId)
    if (parsed.data.status === 'approved' && approvedStep) {
      const sandbox = enforceCopilotSandbox({
        tool: approvedStep.tool,
        sessionId,
        context: { sessionId },
        output: approvedStep.output,
      })
      const frame = sandbox.ok ? buildCheckpointBroadcast(approvedStep) : null
      if (frame) {
        try {
          await postDO(c.env, sessionId, '/copilot/checkpoint', frame.data)
          broadcast = true
          writeEvent(c.env.METRICS_AE, {
            name: 'copilot.checkpoint_broadcast',
            userId,
            sessionId,
            teamId: session.team_id ?? undefined,
            plan: c.get('plan'),
            detail: approvedStep.tool,
            traceId: c.get('trace_id'),
          })
        } catch {
          /* DO unreachable (session not live) — approval stands, no broadcast */
        }
      }
    }

    return c.json({ ok: true, data: { plan, broadcast }, trace_id: c.get('trace_id') })
  })

}
