/** Alert shared types and thresholds (#687). */
// Threshold-based alert detection + operator paging dispatch.
//
// `checkAlert` evaluates SLO thresholds. `dispatchAlert` / `alertCritical` push
// critical results to optional channels:
//   • ALERT_WEBHOOK_URL — Slack/generic webhook POST
//   • SENTRY_DSN — Sentry store API (HTTP, no SDK wrap)
//   • GITHUB_ALERT_TOKEN + GITHUB_ALERT_REPO — auto GitHub issue (label auto-alert)
// When secrets are unset, dispatch is a no-op beyond structured console logging.
//
// GitHub anti-spam: fingerprint (route + reason) keyed in ACTIONS_KV / METRICS_KV,
// reopen/comment on an existing open issue instead of creating duplicates, and a
// global hourly create-rate limit.
//
// Thresholds (v1 — tune after two weeks of baseline data):
//   • p95 latency > 500ms      (SLO: 95% of requests serve in <500ms)
//   • error_rate  > 5%         (5xx / total)
//   • DO crash                 (surfaced via do_crash flag)
//
// The alert message is English-only, operator-facing — NO user data, NO PII.


export const ALERT_THRESHOLDS = {
  p95LatencyMs: 500,
  errorRate: 0.05,
  /** Webhook DLQ depth that pages ops (per team list). */
  webhookDlqWarnSize: 10,
  /** Max new GitHub alert issues created per rolling hour. */
  githubMaxCreatesPerHour: 5,
  /** Min seconds between comments on the same fingerprint issue. */
  githubMinCommentIntervalSec: 900,
  /** KV TTL for fingerprint → issue mapping (30 days). */
  githubFingerprintTtlSec: 30 * 24 * 60 * 60,
} as const

export const GITHUB_ALERT_LABEL = 'auto-alert'

export type AlertInput = {
  route: string
  p95_latency: number
  error_rate: number
  do_crash?: boolean
  request_count?: number
}

export type AlertResult = {
  fired: boolean
  severity: 'none' | 'warn' | 'critical'
  reasons: string[]
  message: string
}

/** Env slice needed for paging — secrets only, never committed. */
export type AlertDispatchEnv = {
  ALERT_WEBHOOK_URL?: string
  SENTRY_DSN?: string
  /** Fine-grained PAT with Issues: write on GITHUB_ALERT_REPO only. */
  GITHUB_ALERT_TOKEN?: string
  /** `owner/repo`, e.g. `SolarnodeCC/Qesto`. */
  GITHUB_ALERT_REPO?: string
  ENV?: string
  /** Preferred KV for fingerprint dedupe; falls back to METRICS_KV. */
  ACTIONS_KV?: KVNamespace
  METRICS_KV?: KVNamespace
}

export type AlertDispatchContext = {
  traceId?: string
  route?: string
  /** Error class / reason key used in GitHub fingerprint (no PII). */
  errorClass?: string
  /** Extra operator-safe fields (no PII). */
  details?: Record<string, string | number | boolean | null>
}

export type DispatchChannels = {
  webhook: boolean
  sentry: boolean
  github: boolean
}

/**
 * Evaluate alert thresholds for a single (route, minute) bucket.
 * DO crash escalates to `critical`; latency or error rate breaches are `warn`
 * unless both fire simultaneously (compound failure → `critical`).
 */

/**
 * Stable fingerprint for dedupe: route + primary reason/errorClass.
 * Path IDs are collapsed so `/api/sessions/01H…/close` shares a bucket.
 */
export function alertFingerprint(route: string, reason: string): string {
  const routeKey = route
    .replace(/\/[0-9A-HJKMNP-TV-Z]{26}\b/gi, '/:id')
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '/:id')
    .replace(/\/\d+\b/g, '/:n')
    .replace(/[^a-zA-Z0-9_/.:-]/g, '_')
    .slice(0, 120)
  const reasonKey = reason.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 80)
  return `${routeKey}::${reasonKey}`
}

/**
 * Page operators when `result` is critical. Warn-level results are logged only.
 * Missing channel secrets → those channels no-op.
 */
