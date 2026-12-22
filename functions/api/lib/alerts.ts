/** Alert detection + dispatch orchestration (#687). */
import { safeLogContext } from './log'
import {
  ALERT_THRESHOLDS,
  alertFingerprint,
  type AlertInput,
  type AlertResult,
  type AlertDispatchEnv,
  type AlertDispatchContext,
  type DispatchChannels,
} from './alerts-types'
import {
  sanitizeDetails,
  postAlertWebhook,
  postSentryEvent,
  postGitHubAlert,
} from './alerts-channels'

export function checkAlert(
  route: string,
  p95_latency: number,
  error_rate: number,
  opts: { do_crash?: boolean; request_count?: number } = {},
): AlertResult {
  const reasons: string[] = []

  if (p95_latency > ALERT_THRESHOLDS.p95LatencyMs) {
    reasons.push(`p95=${Math.round(p95_latency)}ms > ${ALERT_THRESHOLDS.p95LatencyMs}ms`)
  }
  if (error_rate > ALERT_THRESHOLDS.errorRate) {
    // Format as integer percent to avoid float noise in logs.
    const pct = Math.round(error_rate * 1000) / 10
    reasons.push(`error_rate=${pct}% > ${ALERT_THRESHOLDS.errorRate * 100}%`)
  }
  if (opts.do_crash) {
    reasons.push('durable_object_crash')
  }

  if (reasons.length === 0) {
    return { fired: false, severity: 'none', reasons: [], message: '' }
  }

  const severity: AlertResult['severity'] =
    opts.do_crash || reasons.length >= 2 ? 'critical' : 'warn'

  const sampleSuffix =
    typeof opts.request_count === 'number' ? ` (n=${opts.request_count})` : ''
  const message = `[${severity}] route=${route} ${reasons.join('; ')}${sampleSuffix}`

  return { fired: true, severity, reasons, message }
}

/** Convenience wrapper that also accepts the AlertInput shape. */
export function checkAlertInput(input: AlertInput): AlertResult {
  return checkAlert(input.route, input.p95_latency, input.error_rate, {
    ...(typeof input.do_crash === 'boolean' ? { do_crash: input.do_crash } : {}),
    ...(typeof input.request_count === 'number' ? { request_count: input.request_count } : {}),
  })
}

/**
 * Build a synthetic critical AlertResult for ad-hoc paging (cron failure, DLQ
 * growth, unhandled 5xx). Does not evaluate latency/error-rate thresholds.
 */
export function criticalAlert(route: string, reason: string): AlertResult {
  return {
    fired: true,
    severity: 'critical',
    reasons: [reason],
    message: `[critical] route=${route} ${reason}`,
  }
}

export async function dispatchAlert(
  env: AlertDispatchEnv,
  result: AlertResult,
  ctx: AlertDispatchContext = {},
): Promise<DispatchChannels> {
  const empty: DispatchChannels = { webhook: false, sentry: false, github: false }
  if (!result.fired) return empty

  const route = ctx.route ?? 'alerts'
  const traceId = ctx.traceId ?? `alert-${Date.now()}`
  const errorClass = ctx.errorClass ?? result.reasons[0] ?? 'Alert'

  safeLogContext(new Error(result.message), {
    traceId,
    route,
    errorClass: result.severity === 'critical' ? 'CriticalAlert' : 'WarnAlert',
    statusCode: result.severity === 'critical' ? 500 : 200,
  })

  if (result.severity !== 'critical') {
    return empty
  }

  const payload = {
    text: result.message,
    severity: result.severity,
    reasons: result.reasons,
    route,
    traceId,
    env: env.ENV ?? 'unknown',
    ...(ctx.details ? { details: sanitizeDetails(ctx.details) } : {}),
  }

  // Dedupe webhook + Sentry pages per fingerprint (GitHub has its own issue
  // dedupe). Without this, a failing route paged on EVERY 5xx and the queue
  // consumer paged on every retry — an outage became an alert flood.
  const fresh = await claimAlertWindow(env, alertFingerprint(route, errorClass))

  const [webhook, sentry, github] = await Promise.all([
    fresh ? postAlertWebhook(env.ALERT_WEBHOOK_URL, payload) : Promise.resolve(false),
    fresh
      ? postSentryEvent(env.SENTRY_DSN, result.message, {
          traceId,
          route,
          reasons: result.reasons,
        })
      : Promise.resolve(false),
    postGitHubAlert(env, {
      route,
      reason: errorClass,
      message: result.message,
      traceId,
      ...(ctx.details ? { details: ctx.details } : {}),
    }),
  ])
  return { webhook, sentry, github }
}

/** Window in which identical (route, errorClass) pages are suppressed. */
export const ALERT_DEDUP_WINDOW_SEC = 600
const recentAlerts = new Map<string, number>()

/**
 * True when this fingerprint has not paged within the window (and claims it).
 * In-isolate map first (cheap, no I/O), then KV when bound so other isolates
 * dedupe too. Fails OPEN: a KV fault must never swallow a page.
 */
async function claimAlertWindow(env: AlertDispatchEnv, fingerprint: string): Promise<boolean> {
  const now = Date.now()
  const last = recentAlerts.get(fingerprint)
  if (last !== undefined && now - last < ALERT_DEDUP_WINDOW_SEC * 1000) return false
  recentAlerts.set(fingerprint, now)
  if (recentAlerts.size > 500) recentAlerts.clear()
  const kv = env.ACTIONS_KV ?? env.METRICS_KV
  if (!kv) return true
  const key = `alert:dedup:${fingerprint}`
  try {
    if (await kv.get(key)) return false
    await kv.put(key, String(now), { expirationTtl: ALERT_DEDUP_WINDOW_SEC })
  } catch {
    return true
  }
  return true
}

/** Test helper. */
export function __resetAlertDedup(): void {
  recentAlerts.clear()
}

/**
 * Evaluate thresholds and dispatch if critical. Convenience for metrics rollups.
 */
export async function evaluateAndDispatchAlert(
  env: AlertDispatchEnv,
  input: AlertInput,
  ctx: AlertDispatchContext = {},
): Promise<AlertResult> {
  const result = checkAlertInput(input)
  if (result.fired) {
    await dispatchAlert(env, result, { ...ctx, route: ctx.route ?? input.route })
  }
  return result
}

/**
 * Fire a critical page for an already-known failure (5xx, cron, DLQ growth).
 * Always logs via safeLogContext; network paging only when secrets are set.
 */
export async function alertCritical(
  env: AlertDispatchEnv,
  route: string,
  reason: string,
  ctx: AlertDispatchContext = {},
): Promise<void> {
  await dispatchAlert(env, criticalAlert(route, reason), {
    ...ctx,
    route: ctx.route ?? route,
    errorClass: ctx.errorClass ?? reason,
  })
}

/** Drop anything that looks like an email / token from detail values. */

export {
  ALERT_THRESHOLDS,
  GITHUB_ALERT_LABEL,
  alertFingerprint,
  type AlertInput,
  type AlertResult,
  type AlertDispatchEnv,
  type AlertDispatchContext,
  type DispatchChannels,
} from './alerts-types'
export { parseSentryDsn, parseGitHubAlertRepo } from './alerts-channels'
