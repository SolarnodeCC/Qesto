/** Shared copilot route helpers/schemas (#687). */
/**
 * AI-401–AI-404 — copilot context bundle API (S71).
 */
import { z } from 'zod'
import { type AuthVariables } from '../middleware/auth'
import { type PlanVariables } from '../middleware/plan'
import { DRAFT_POLL_INTENT_MAX, DRAFT_POLL_FOCUS_MAX } from '../lib/copilot-draft-poll'
import { buildLiveContext, emptyLiveContext, parseSnapshotResponse, type CopilotLiveContext } from '../lib/copilot-live-context'
import { getSessionRoomStub } from './sessions/shared'
import type { Env } from '../types'

export type LiveContextResult =
  | { ok: true; context: CopilotLiveContext }
  | { ok: false; status: 404 | 403; code: string; message: string }

/**
 * Resolve the aggregate live context for a session: owner-checks it, returns an
 * empty context for non-live sessions, otherwise reads the DO snapshot (COPILOT-01).
 * Shared by the live-context and suggest endpoints (ADR-0046).
 */
export async function loadLiveContext(env: Env, sessionId: string, userId: string): Promise<LiveContextResult> {
  const session = await env.DB.prepare(`SELECT id, status, owner_id FROM sessions WHERE id = ?1`)
    .bind(sessionId)
    .first<{ id: string; status: string; owner_id: string }>()

  if (!session) return { ok: false, status: 404, code: 'not_found', message: 'Session not found' }
  if (session.owner_id !== userId) return { ok: false, status: 403, code: 'forbidden', message: 'Not session owner' }

  if (session.status !== 'live' && session.status !== 'energizing') {
    return { ok: true, context: emptyLiveContext(sessionId) }
  }

  let snapshot = null
  try {
    const room = await getSessionRoomStub(env, sessionId)
    const res = await room.fetch('https://do.internal/copilot/snapshot')
    snapshot = parseSnapshotResponse(await res.json().catch(() => null))
  } catch {
    snapshot = null
  }
  return { ok: true, context: snapshot ? buildLiveContext(sessionId, snapshot) : emptyLiveContext(sessionId) }
}

export const TurnBodySchema = z.object({
  message: z.string().min(1).max(2000),
})

export const DraftPollBodySchema = z.object({
  intent: z.string().min(1).max(DRAFT_POLL_INTENT_MAX),
  focusArea: z.string().max(DRAFT_POLL_FOCUS_MAX).optional(),
  language: z.string().min(2).max(10).optional(),
})

export const AcceptSuggestionSchema = z.object({
  kind: z.enum(['followup_question', 'poll_draft', 'disengagement_alert', 'pacing']).optional(),
})

export const PlanStepActionSchema = z.object({
  status: z.enum(['approved', 'dismissed']),
})

export type Vars = AuthVariables & PlanVariables

export const ValidateBodySchema = z.object({
  context: z.unknown(),
})

