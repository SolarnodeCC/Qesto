// CODE-SPLIT-01 — shared session route helpers.
import { ulid } from '../../lib/ulid'
import { writeEvent } from '../../lib/observability'
import type { AuthVariables } from '../../middleware/auth'
import type { PlanVariables } from '../../middleware/plan'
import { denyFeature, featureAllowed, questionKindFeature } from '../../lib/entitlements'
import { validateKvJson, PollOptionArraySchema } from '../../lib/protocol-schemas'
import type { PollQuestionInput } from '../../lib/domain-schemas'
import type { LiveQuestion } from '../../realtime'
import type { Env, PlanQuotas, PlanTier, Question, Session } from '../../types'
import type { Team } from '../teams'
import { effectiveTeamPermissionsForUser, type Permission } from '../../lib/authz'
import { readKvJson } from '../../lib/kv'
import { teamDocumentKey } from '../../lib/kv-keys'
import { ignoreSchemaPatchError, logEvent } from '../../lib/log'
import { ensureTownhallSchema } from '../../lib/session-schema-repair'

export type SessionVars = AuthVariables & PlanVariables
export type SessionRow = Session & { team_id: string | null }

export type Sprint19JourneyEvent =
  | 'wizard.opened'
  | 'wizard.completed'
  | 'ai.suggestions_resolved'
  | 'launchpad.opened'
  | 'launchpad.launch_attempt'
  | 'launchpad.launch_success'
  | 'launchpad.launch_failed'
  | 'preflight.checked'
  | 'preflight.failed'

// Apply schema columns that may be missing on older D1 databases (pre-migration 0008).
// Runs once per worker cold-start; subsequent calls are no-ops after the columns exist.
let _schemaPatchDone = false
export async function patchSchemaIfNeeded(db: D1Database): Promise<void> {
  if (_schemaPatchDone) return
  _schemaPatchDone = true
  await db.prepare(`ALTER TABLE sessions ADD COLUMN vote_policy TEXT NOT NULL DEFAULT 'once' CHECK (vote_policy IN ('once','multi','react'))`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  // Avoid adding a narrow session_mode CHECK — legacy patch left prod unable to set 'townhall'.
  await db.prepare(`ALTER TABLE sessions ADD COLUMN session_mode TEXT NOT NULL DEFAULT 'reflection'`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  // OBS-001: analytics segmentation column. Nullable — individual (no-team) sessions remain valid.
  await db.prepare(`ALTER TABLE sessions ADD COLUMN team_id TEXT DEFAULT NULL`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  // Sprint 18 prereq: AI provenance + GDPR consent audit trail for wizard generation.
  await db.prepare(`ALTER TABLE sessions ADD COLUMN ai_generated INTEGER NOT NULL DEFAULT 0`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  await db.prepare(`ALTER TABLE sessions ADD COLUMN ai_consent_at INTEGER`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  await db.prepare(`ALTER TABLE sessions ADD COLUMN ai_grounding_hash TEXT`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  await db.prepare(`ALTER TABLE sessions ADD COLUMN ai_accepted_count INTEGER NOT NULL DEFAULT 0`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  await db.prepare(`ALTER TABLE sessions ADD COLUMN ai_dismissed_count INTEGER NOT NULL DEFAULT 0`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  await db.prepare(`ALTER TABLE sessions ADD COLUMN ai_recap_model TEXT`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  await db.prepare(`ALTER TABLE sessions ADD COLUMN ai_recap_edited_at INTEGER`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  // DD-03 (migration 0082): /start writes the per-session voter salt. Without the
  // column the start UPDATE throws and every launch 500s, so self-heal it here too.
  await db.prepare(`ALTER TABLE sessions ADD COLUMN voter_salt TEXT`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS sprint19_events (
      id TEXT PRIMARY KEY,
      event_name TEXT NOT NULL,
      user_id TEXT NOT NULL,
      session_id TEXT,
      team_id TEXT,
      plan TEXT,
      count INTEGER NOT NULL DEFAULT 0,
      value REAL NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      trace_id TEXT NOT NULL
    )`,
  ).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  await db.prepare(`CREATE INDEX IF NOT EXISTS idx_sprint19_events_name_created ON sprint19_events(event_name, created_at)`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  await db.prepare(`CREATE INDEX IF NOT EXISTS idx_sprint19_events_session ON sprint19_events(session_id)`).run().catch((err) => ignoreSchemaPatchError(err, 'sessions.patchSchemaIfNeeded'))
  await ensureTownhallSchema(db).catch((err) => {
    logEvent({
      event: 'patchSchemaIfNeeded.ensureTownhallSchema_failed',
      errorClass: err instanceof Error ? err.name : 'UnknownError',
      message: err instanceof Error ? err.message : String(err),
    })
  })
}

export async function presenterPermissionsForSession(
  env: Env,
  session: SessionRow,
  userId: string,
): Promise<Permission[] | undefined> {
  if (!session.team_id) return undefined
  const team = await readKvJson<Team>(env.TEAMS_KV, teamDocumentKey(session.team_id))
  if (!team) {
    // The session owner always controls their own session. Returning [] here
    // (team document missing/deleted from KV) handed the owner the presenter
    // role with zero permissions: they could not advance, go back or pause.
    // Non-owners still get nothing.
    if (session.owner_id === userId) {
      logEvent({ event: 'presenter_permissions.team_missing_owner_fallback', sessionId: session.id, teamId: session.team_id }, 'warn')
      return undefined
    }
    return []
  }
  return effectiveTeamPermissionsForUser(env.DB, team, userId)
}

type QuestionRow = {
  id: string
  session_id: string
  position: number
  kind: Question['kind']
  prompt: string
  options_json: string
  created_at: number
}

export function rowToQuestion(row: QuestionRow): Question {
  const parsed = validateKvJson(row.options_json, PollOptionArraySchema) ?? []
  return {
    id: row.id,
    session_id: row.session_id,
    position: row.position,
    kind: row.kind,
    prompt: row.prompt,
    options: parsed,
    created_at: row.created_at,
  }
}

export function deniedQuestionFeature(plan: PlanTier, quotas: PlanQuotas, kind: Question['kind']) {
  const feature = questionKindFeature(kind)
  if (!feature || featureAllowed(quotas, feature)) return null
  return denyFeature(plan, feature)
}

export async function recordSprint19JourneyEvent(
  env: Env,
  event: {
    name: Sprint19JourneyEvent
    userId: string
    sessionId?: string | undefined
    teamId?: string | null | undefined
    plan?: PlanTier | undefined
    count?: number | undefined
    value?: number | undefined
    durationMs?: number | undefined
    traceId: string
  },
): Promise<void> {
  writeEvent(env.METRICS_AE, {
    name: event.name,
    userId: event.userId,
    sessionId: event.sessionId,
    teamId: event.teamId ?? undefined,
    plan: event.plan,
    count: event.count,
    value: event.value,
    durationMs: event.durationMs,
    traceId: event.traceId,
  })
  await env.DB
    .prepare(
      `INSERT INTO sprint19_events
       (id, event_name, user_id, session_id, team_id, plan, count, value, duration_ms, created_at, trace_id)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
    )
    .bind(
      ulid(),
      event.name,
      event.userId,
      event.sessionId ?? null,
      event.teamId ?? null,
      event.plan ?? null,
      event.count ?? 0,
      event.value ?? 0,
      event.durationMs ?? 0,
      Date.now(),
      event.traceId,
    )
    .run()
    .catch(() => {
      // Measurement must fail open; missing local migrations should not break the product path.
    })
}

export async function fetchSession(db: D1Database, id: string, ownerId: string): Promise<Session | null> {
  const row = await db
    .prepare(
      `SELECT id, owner_id, code, title, status, anonymity, vote_policy, session_mode,
              townhall_moderation,
              created_at, started_at, closed_at, archived_at, team_id,
              workspace_id, workspace_seq,
              ai_generated, ai_consent_at, ai_grounding_hash,
              ai_accepted_count, ai_dismissed_count,
              ai_recap_model, ai_recap_edited_at
         FROM sessions
        WHERE id = ?1 AND owner_id = ?2`,
    )
    .bind(id, ownerId)
    .first<SessionRow>()
  return row ?? null
}

/**
 * Load session and verify caller has required access level.
 * Checks both owner_id (exclusive owner) and team membership (co-access).
 *
 * @param db Database connection
 * @param sessionId Session ID to load
 * @param userId Caller's user ID
 * @param options.requireOwner If true, only owner can access. If false, team members with appropriate permission can access.
 * @returns Session if authorized, null if not found or unauthorized
 */
export async function requireSessionAccess(
  db: D1Database,
  sessionId: string,
  userId: string,
  options: { requireOwner?: boolean } = {},
): Promise<SessionRow | null> {
  const session = await db
    .prepare(
      `SELECT id, owner_id, code, title, status, anonymity, vote_policy, session_mode,
              townhall_moderation,
              created_at, started_at, closed_at, archived_at, team_id,
              workspace_id, workspace_seq,
              ai_generated, ai_consent_at, ai_grounding_hash,
              ai_accepted_count, ai_dismissed_count,
              ai_recap_model, ai_recap_edited_at
         FROM sessions
        WHERE id = ?1`,
    )
    .bind(sessionId)
    .first<SessionRow>()

  if (!session) return null

  // Owner always has access
  if (session.owner_id === userId) return session

  // If owner-only access required, reject non-owners
  if (options.requireOwner) return null

  // Team co-access not yet implemented (future: check team membership)
  // For now, non-owners without team implementation are denied
  return null
}

export async function fetchOwnerSessionTitles(db: D1Database, ownerId: string): Promise<string[]> {
  const { results } = await db
    .prepare(`SELECT title FROM sessions WHERE owner_id = ?1`)
    .bind(ownerId)
    .all<{ title: string }>()
  return (results ?? []).map((r) => r.title)
}

export async function fetchQuestions(db: D1Database, sessionId: string): Promise<Question[]> {
  const { results } = await db
    .prepare(
      `SELECT id, session_id, position, kind, prompt, options_json, created_at
         FROM questions
        WHERE session_id = ?1
        ORDER BY position ASC`,
    )
    .bind(sessionId)
    .all<QuestionRow>()
  return (results ?? []).map(rowToQuestion)
}

// Aggregate persisted votes for a whole session, keyed per question then per
// option (or per response text for open/word_cloud, where `option_id` holds the
// response). Returns Map<questionId, Map<optionId, count>>. Shared by the recap
// results route and the rich export routes.
export async function loadSessionVoteMap(
  db: D1Database,
  sessionId: string,
): Promise<Map<string, Map<string, number>>> {
  const { results } = await db
    .prepare(
      `SELECT question_id, option_id, COUNT(*) AS count
         FROM votes
        WHERE session_id = ?1
     GROUP BY question_id, option_id`,
    )
    .bind(sessionId)
    .all<{ question_id: string; option_id: string; count: number }>()
  const map = new Map<string, Map<string, number>>()
  for (const row of results ?? []) {
    let inner = map.get(row.question_id)
    if (!inner) {
      inner = new Map<string, number>()
      map.set(row.question_id, inner)
    }
    inner.set(row.option_id, row.count)
  }
  return map
}

export async function upsertPollQuestion(
  db: D1Database,
  sessionId: string,
  input: PollQuestionInput,
): Promise<Question> {
  // Replace only position 0, leaving questions at other positions intact.
  await db.prepare(`DELETE FROM questions WHERE session_id = ?1 AND position = 0`).bind(sessionId).run()
  const id = ulid()
  const now = Date.now()
  const optionsJson = JSON.stringify(input.options)
  await db
    .prepare(
      `INSERT INTO questions (id, session_id, position, kind, prompt, options_json, created_at)
       VALUES (?1, ?2, 0, ?3, ?4, ?5, ?6)`,
    )
    .bind(id, sessionId, input.kind, input.prompt, optionsJson, now)
    .run()
  return {
    id,
    session_id: sessionId,
    position: 0,
    kind: input.kind,
    prompt: input.prompt,
    options: input.options,
    created_at: now,
  }
}

export async function fetchSessionByCode(db: D1Database, code: string): Promise<Session | null> {
  const row = await db
    .prepare(
      `SELECT id, owner_id, code, title, status, anonymity, vote_policy, session_mode,
              created_at, started_at, closed_at, archived_at, team_id
         FROM sessions
        WHERE code = ?1`,
    )
    .bind(code)
    .first<SessionRow>()
  return row ?? null
}

export function questionToLive(q: Question): LiveQuestion {
  return { id: q.id, kind: q.kind, prompt: q.prompt, options: q.options }
}

// Thrown when the SESSION_ROOM Durable Object binding is absent from the
// runtime (e.g. the Pages project is missing the DO binding, or the DO-hosting
// Worker failed to deploy). This is a *deterministic* infrastructure failure —
// every session/mode fails identically and no retry can help — so it must be
// surfaced distinctly instead of masquerading as a transient `TypeError`.

export {
  DOBindingUnavailableError,
  isDeterministicDOFailure,
  getSessionRoom,
  getSessionRoomStub,
  describeDOError,
  fetchDO,
  postDO,
} from './session-do'
export { precomputeInsights, hashGrounding } from './session-insights'
