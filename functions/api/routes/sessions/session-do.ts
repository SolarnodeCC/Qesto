import type { Env } from '../../types'
import { logEvent } from '../../lib/log'
export class DOBindingUnavailableError extends Error {
  readonly binding = 'SESSION_ROOM'
  constructor() {
    super('SESSION_ROOM Durable Object binding is not available in this runtime')
    this.name = 'DOBindingUnavailableError'
  }
}

// True for failures that will recur identically on every attempt — retrying is
// pointless and only prolongs the outage for the user. A missing binding is the
// canonical case; classifying it here keeps the retry/response logic in one place.
export function isDeterministicDOFailure(err: unknown): boolean {
  return err instanceof DOBindingUnavailableError
}

export async function getSessionRoom(env: Env, sessionId: string): Promise<DurableObjectStub> {
  // Guard the binding before touching it: if SESSION_ROOM is unwired,
  // `env.SESSION_ROOM.idFromName` is a bare `TypeError` buried inside
  // `do.stub_fetch_rejected`. Detecting it here yields an actionable,
  // greppable signal (`do.binding_unavailable`) and a typed, non-retryable error.
  if (typeof env.SESSION_ROOM?.idFromName !== 'function') {
    throw new DOBindingUnavailableError()
  }
  const id = env.SESSION_ROOM.idFromName(sessionId)
  return env.SESSION_ROOM.get(id)
}

// Classifies a room.fetch rejection for structured logging. Cloudflare DO
// exceptions carry `retryable` (request confirmed NOT delivered — safe to
// retry regardless of idempotency) and `overloaded` flags.
export function describeDOError(err: unknown): {
  errorClass: string
  errorMessage: string
  retryable: boolean
  overloaded: boolean
  stack?: string
} {
  return {
    errorClass: err instanceof Error ? err.name : 'UnknownError',
    errorMessage: err instanceof Error ? err.message : String(err),
    retryable: (err as { retryable?: boolean })?.retryable === true,
    overloaded: (err as { overloaded?: boolean })?.overloaded === true,
    ...(err instanceof Error && err.stack ? { stack: err.stack } : {}),
  }
}

// Single choke point for SessionRoom DO fetches. A rejection here used to
// surface to the caller as an opaque "Session room unavailable" with no
// diagnostics; now every rejection is logged with class/message/retryable,
// and rejections Cloudflare marks `retryable` (guaranteed undelivered) get
// exactly one retry on a fresh room binding, per CF guidance.
export async function fetchDO(env: Env, sessionId: string, path: string, init: RequestInit): Promise<Response> {
  const url = `https://do.internal${path}`
  try {
    const room = await getSessionRoom(env, sessionId)
    return await room.fetch(url, init)
  } catch (err) {
    // A missing DO binding is deterministic and infrastructural — log it under a
    // distinct, greppable event so it is not lost among transient room blips, and
    // never retry (a fresh room binding cannot conjure a binding that isn't wired up).
    if (isDeterministicDOFailure(err)) {
      logEvent({ event: 'do.binding_unavailable', session_id: sessionId, path, ...describeDOError(err) })
      throw err
    }
    const info = describeDOError(err)
    logEvent({ event: 'do.stub_fetch_rejected', session_id: sessionId, path, attempt: 1, ...info })
    if (!info.retryable) throw err
    try {
      const room = await getSessionRoom(env, sessionId)
      const res = await room.fetch(url, init)
      logEvent({ event: 'do.stub_fetch_retry_success', session_id: sessionId, path })
      return res
    } catch (err2) {
      logEvent({ event: 'do.stub_fetch_rejected', session_id: sessionId, path, attempt: 2, ...describeDOError(err2) })
      throw err2
    }
  }
}

export async function postDO(env: Env, sessionId: string, path: string, body?: unknown): Promise<Response> {
  // Stringify before any fetch so a serialisation throw happens once, up
  // front, and is classed by the caller's catch instead of aborting a retry.
  const init: RequestInit = {
    method: 'POST',
    ...(body !== undefined
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  }
  return fetchDO(env, sessionId, path, init)
}

// Best-effort background insight generation triggered on session close.
// Runs via waitUntil so it never delays the close response.
// Only fires for team-plan users (cross-session intelligence is Team-tier, ADR-0045).
//
// INSIGHTS-02 (ADR-0045 Tier-1):
//   - ZK guard: zero-knowledge sessions never contribute to any cross-session store.
//   - Writes the per-session aggregate to `insights_daily` (team_id + embedding_ref),
//     idempotently (UNIQUE(session_id, day)).
//   - Upserts the session embedding with `team_id` metadata for later clustering.
//   - Emits `insight.aggregated` so the rollup cron / KPIs can observe coverage.

/** @deprecated Prefer getSessionRoom */
export const getSessionRoomStub = getSessionRoom
