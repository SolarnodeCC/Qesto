/** Alert delivery channels (#687). */
import { safeLogContext } from './log'
import {
  ALERT_THRESHOLDS,
  GITHUB_ALERT_LABEL,
  alertFingerprint,
  type AlertDispatchEnv,
} from './alerts-types'

export function sanitizeDetails(
  details: Record<string, string | number | boolean | null>,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {}
  for (const [k, v] of Object.entries(details)) {
    if (typeof v === 'string') {
      out[k] = v
        .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED]')
        .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]')
        .slice(0, 200)
    } else {
      out[k] = v
    }
  }
  return out
}

export async function postAlertWebhook(
  url: string | undefined,
  payload: Record<string, unknown>,
): Promise<boolean> {
  if (!url) return false
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5_000),
    })
    return res.ok
  } catch {
    // Paging must never throw into the request/cron path.
    return false
  }
}

/**
 * Optional Sentry capture via the public store API (no @sentry/cloudflare SDK).
 * Dual Worker + Pages entry makes `withSentry` wrapping non-clean; HTTP store
 * works for both when SENTRY_DSN is set. No-op when unset.
 *
 * DSN format: https://<publicKey>@<host>/<projectId>
 */
export async function postSentryEvent(
  dsn: string | undefined,
  message: string,
  tags: Record<string, string | string[]>,
): Promise<boolean> {
  if (!dsn) return false
  try {
    const parsed = parseSentryDsn(dsn)
    if (!parsed) return false
    const { publicKey, host, projectId } = parsed
    const url = `https://${host}/api/${projectId}/store/`
    const event = {
      event_id: crypto.randomUUID().replace(/-/g, ''),
      timestamp: new Date().toISOString(),
      platform: 'javascript',
      level: 'error',
      logger: 'qesto.alerts',
      message,
      tags: {
        ...Object.fromEntries(
          Object.entries(tags).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v]),
        ),
      },
      environment: 'production',
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=qesto-alerts/1.0, sentry_key=${publicKey}`,
      },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(5_000),
    })
    return res.ok
  } catch {
    return false
  }
}

/** Exported for unit tests. */
export function parseSentryDsn(
  dsn: string,
): { publicKey: string; host: string; projectId: string } | null {
  try {
    const u = new URL(dsn)
    const publicKey = u.username
    const projectId = u.pathname.replace(/^\//, '').split('/')[0]
    if (!publicKey || !projectId || !u.host) return null
    return { publicKey, host: u.host, projectId }
  } catch {
    return null
  }
}

// ── GitHub Issues channel ────────────────────────────────────────────────────

type GitHubAlertInput = {
  route: string
  reason: string
  message: string
  traceId: string
  details?: Record<string, string | number | boolean | null>
}

type FingerprintState = {
  issueNumber: number
  count: number
  lastCommentAt: number
}

export function alertKv(env: AlertDispatchEnv): KVNamespace | null {
  return env.ACTIONS_KV ?? env.METRICS_KV ?? null
}

export function fingerprintKvKey(fp: string): string {
  return `alert:gh:fp:${fp}`
}

export function rateLimitKvKey(hourBucket: string): string {
  return `alert:gh:rate:${hourBucket}`
}

/** Parse `owner/repo`; reject anything else. */
export function parseGitHubAlertRepo(repo: string | undefined): { owner: string; repo: string } | null {
  if (!repo) return null
  const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(repo.trim())
  if (!m) return null
  return { owner: m[1], repo: m[2] }
}

/**
 * Create or bump a GitHub issue for a critical alert.
 * No-op without GITHUB_ALERT_TOKEN. Never embeds PII — only route, error class,
 * sanitized reason, env name, and opaque trace id.
 */
export async function postGitHubAlert(env: AlertDispatchEnv, input: GitHubAlertInput): Promise<boolean> {
  const token = env.GITHUB_ALERT_TOKEN
  const parsed = parseGitHubAlertRepo(env.GITHUB_ALERT_REPO)
  if (!token || !parsed) return false

  const kv = alertKv(env)
  const fp = alertFingerprint(input.route, input.reason)
  const now = Date.now()

  try {
    // Rate-limit new creates (comments on existing issues still allowed).
    if (kv) {
      const hourBucket = new Date(now).toISOString().slice(0, 13) // YYYY-MM-DDTHH
      const rateKey = rateLimitKvKey(hourBucket)
      const rawRate = await kv.get(rateKey)
      const creates = rawRate ? Number.parseInt(rawRate, 10) || 0 : 0

      const existing = await readFingerprintState(kv, fp)
      if (existing) {
        return bumpExistingGitHubIssue(env, parsed, token, kv, fp, existing, input, now)
      }

      if (creates >= ALERT_THRESHOLDS.githubMaxCreatesPerHour) {
        safeLogContext(new Error('GitHub alert create rate limit hit'), {
          traceId: input.traceId,
          route: input.route,
          errorClass: 'GitHubAlertRateLimited',
          statusCode: 429,
        })
        return false
      }

      const created = await createGitHubIssue(parsed, token, input, env.ENV)
      if (!created) return false

      await kv.put(
        fingerprintKvKey(fp),
        JSON.stringify({ issueNumber: created.number, count: 1, lastCommentAt: now } satisfies FingerprintState),
        { expirationTtl: ALERT_THRESHOLDS.githubFingerprintTtlSec },
      )
      await kv.put(rateKey, String(creates + 1), { expirationTtl: 2 * 60 * 60 })
      return true
    }

    // No KV → best-effort create without dedupe (still labelled).
    const created = await createGitHubIssue(parsed, token, input, env.ENV)
    return Boolean(created)
  } catch {
    return false
  }
}

export async function readFingerprintState(kv: KVNamespace, fp: string): Promise<FingerprintState | null> {
  try {
    const raw = await kv.get(fingerprintKvKey(fp))
    if (!raw) return null
    const parsed = JSON.parse(raw) as FingerprintState
    if (typeof parsed.issueNumber !== 'number') return null
    return {
      issueNumber: parsed.issueNumber,
      count: typeof parsed.count === 'number' ? parsed.count : 1,
      lastCommentAt: typeof parsed.lastCommentAt === 'number' ? parsed.lastCommentAt : 0,
    }
  } catch {
    return null
  }
}

export async function bumpExistingGitHubIssue(
  env: AlertDispatchEnv,
  repo: { owner: string; repo: string },
  token: string,
  kv: KVNamespace,
  fp: string,
  state: FingerprintState,
  input: GitHubAlertInput,
  now: number,
): Promise<boolean> {
  const minIntervalMs = ALERT_THRESHOLDS.githubMinCommentIntervalSec * 1000
  const nextCount = state.count + 1

  // Always refresh the fingerprint counter in KV.
  const nextState: FingerprintState = {
    issueNumber: state.issueNumber,
    count: nextCount,
    lastCommentAt: state.lastCommentAt,
  }

  // Skip noisy comments within the interval — counter still increments in KV.
  if (now - state.lastCommentAt < minIntervalMs) {
    await kv.put(fingerprintKvKey(fp), JSON.stringify(nextState), {
      expirationTtl: ALERT_THRESHOLDS.githubFingerprintTtlSec,
    })
    return true
  }

  const open = await ensureIssueOpen(repo, token, state.issueNumber)
  if (!open) {
    // Issue closed or gone — allow a fresh create on next fire by clearing KV.
    await kv.delete(fingerprintKvKey(fp))
    const created = await createGitHubIssue(repo, token, input, env.ENV)
    if (!created) return false
    await kv.put(
      fingerprintKvKey(fp),
      JSON.stringify({ issueNumber: created.number, count: 1, lastCommentAt: now } satisfies FingerprintState),
      { expirationTtl: ALERT_THRESHOLDS.githubFingerprintTtlSec },
    )
    return true
  }

  const body = [
    `### Recurrence (×${nextCount})`,
    '',
    `- **route:** \`${input.route}\``,
    `- **error:** \`${input.reason}\``,
    `- **env:** \`${env.ENV ?? 'unknown'}\``,
    `- **trace_id:** \`${input.traceId}\``,
    `- **at:** ${new Date(now).toISOString()}`,
    '',
    '_Auto-generated by Qesto `alertCritical`. No user/PII data included._',
  ].join('\n')

  const commented = await githubFetch(repo, token, `issues/${state.issueNumber}/comments`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  })

  nextState.lastCommentAt = now
  await kv.put(fingerprintKvKey(fp), JSON.stringify(nextState), {
    expirationTtl: ALERT_THRESHOLDS.githubFingerprintTtlSec,
  })
  return commented
}

export async function ensureIssueOpen(
  repo: { owner: string; repo: string },
  token: string,
  issueNumber: number,
): Promise<boolean> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo.owner}/${repo.repo}/issues/${issueNumber}`,
      {
        headers: githubHeaders(token),
        signal: AbortSignal.timeout(5_000),
      },
    )
    if (!res.ok) return false
    const data = (await res.json()) as { state?: string }
    return data.state === 'open'
  } catch {
    return false
  }
}

export async function createGitHubIssue(
  repo: { owner: string; repo: string },
  token: string,
  input: GitHubAlertInput,
  envName: string | undefined,
): Promise<{ number: number } | null> {
  const title = `[auto-alert] ${input.route} — ${input.reason}`.slice(0, 200)
  const body = [
    '## Critical alert',
    '',
    `- **route:** \`${input.route}\``,
    `- **error:** \`${input.reason}\``,
    `- **summary:** ${input.message.slice(0, 300)}`,
    `- **env:** \`${envName ?? 'unknown'}\``,
    `- **trace_id:** \`${input.traceId}\``,
    `- **fingerprint:** \`${alertFingerprint(input.route, input.reason)}\``,
    '',
    '_Auto-generated by Qesto alerting. Contains no user data, emails, tokens, or request bodies._',
    '_Label: `auto-alert`. Close when resolved; a new occurrence will open a fresh issue._',
  ].join('\n')

  try {
    const res = await fetch(`https://api.github.com/repos/${repo.owner}/${repo.repo}/issues`, {
      method: 'POST',
      headers: githubHeaders(token),
      body: JSON.stringify({
        title,
        body,
        labels: [GITHUB_ALERT_LABEL],
      }),
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) return null
    const data = (await res.json()) as { number?: number }
    if (typeof data.number !== 'number') return null
    return { number: data.number }
  } catch {
    return null
  }
}

export function githubHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'qesto-alerts',
    'content-type': 'application/json',
  }
}

export async function githubFetch(
  repo: { owner: string; repo: string },
  token: string,
  path: string,
  init: RequestInit,
): Promise<boolean> {
  try {
    const res = await fetch(`https://api.github.com/repos/${repo.owner}/${repo.repo}/${path}`, {
      ...init,
      headers: { ...githubHeaders(token), ...(init.headers as Record<string, string> | undefined) },
      signal: AbortSignal.timeout(8_000),
    })
    return res.ok
  } catch {
    return false
  }
}
