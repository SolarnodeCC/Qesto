// Session insights precompute helpers (split from shared.ts for #687).
import { checkInsightsAllowed } from '../../lib/insights-guards'
import { fetchSessionAIGovernanceForOwner } from '../../lib/session-repository'
import { ulid } from '../../lib/ulid'
import { writeEvent } from '../../lib/observability'
import { readKvText, writeKvJson } from '../../lib/kv'
import { validateKvJson, PollOptionArraySchema } from '../../lib/protocol-schemas'
import { extractThemes, INSIGHTS_MODEL, type InsightTheme } from '../../lib/ai-insights'
import { upsertInsightsSessionVector } from '../../lib/insights-vectorize'
import { upsertInsightsDaily } from '../../lib/team-insights'
import { toInsightsInput, type SessionBundle, type QuestionBreakdown } from '../../lib/session-bundle'
import type { Env, PlanTier } from '../../types'
import { INSIGHTS_SHARED_CACHE_TTL_SECONDS } from '../../lib/constants'
import { CachedThemeLabelsSchema, decodeKvJson } from '../../lib/boundary-decode'
import { logBestEffort, logEvent } from '../../lib/log'
import { effectivePlan } from '../../lib/free-access'

export async function precomputeInsights(
  env: Env,
  sessionId: string,
  sessionTitle: string,
  ownerId: string,
  opts: {
    anonymity?: string | null
    teamId?: string | null
    plan?: PlanTier | undefined
    traceId?: string | undefined
  } = {},
): Promise<void> {
  const MODEL = INSIGHTS_MODEL
  const cacheKey = `insights:${sessionId}`

  // ZK exclusion at the write boundary (ADR-0045 §4) — defence in depth, not a
  // query-time filter that can be forgotten. ZK sessions are structurally absent
  // from insights_daily, the vector metadata, and therefore every rollup.
  if (opts.anonymity === 'zero_knowledge') {
    logEvent({ event: 'insights.precompute.zk_skip', sessionId })
    return
  }

  // REV-06 consent: AI-generated sessions need a recorded consent timestamp
  // before ANY AI summarisation — the request-time routes enforce this, and the
  // close-time precompute must too. Unknown governance state fails closed.
  try {
    const gov = await fetchSessionAIGovernanceForOwner(env.DB, sessionId, ownerId)
    const guard = checkInsightsAllowed({
      anonymity: gov?.anonymity ?? opts.anonymity ?? null,
      ai_generated: gov?.ai_generated ?? null,
      ai_consent_at: gov?.ai_consent_at ?? null,
    })
    if (!guard.allowed) {
      logEvent({ event: 'insights.precompute.governance_skip', sessionId, reason: guard.code })
      return
    }
  } catch (err) {
    logBestEffort(err, { traceId: opts.traceId ?? 'precompute', route: 'insights.precompute', operation: 'd1.read', reason: 'governance_lookup_failed_skip' })
    return
  }

  // Team-tier gate. This runs off a request, so `planMiddleware` never touched
  // it — ADR-0074's promo override has to be applied at the read or the
  // precompute keeps silently skipping every account during the window.
  const userRow = await env.DB.prepare(`SELECT plan FROM users WHERE id = ?1`)
    .bind(ownerId)
    .first<{ plan: string }>()
  const storedPlan: PlanTier = isPlanTier(userRow?.plan) ? userRow.plan : 'free'
  if (effectivePlan(env, storedPlan) !== 'team') return

  // Collect open-ended responses
  const openRows = await env.DB.prepare(
    `SELECT v.option_id AS text
       FROM votes v
       JOIN questions q ON q.id = v.question_id
      WHERE v.session_id = ?1 AND q.kind = 'open'
      ORDER BY v.submitted_at ASC
      LIMIT 500`,
  )
    .bind(sessionId)
    .all<{ text: string }>()
  const openResponses = (openRows.results ?? []).map((r) => r.text).filter(Boolean)

  // Collect poll/ranking/consent breakdowns
  const qRows = await env.DB.prepare(
    `SELECT id, prompt, kind, options_json
       FROM questions
      WHERE session_id = ?1
        AND kind IN ('poll', 'ranking', 'consent')
      ORDER BY position`,
  )
    .bind(sessionId)
    .all<{ id: string; prompt: string; kind: string; options_json: string }>()

  const pollBreakdown: QuestionBreakdown[] = []
  for (const q of qRows.results ?? []) {
    const voteRows = await env.DB.prepare(
      `SELECT option_id, COUNT(*) AS votes FROM votes WHERE question_id = ?1 GROUP BY option_id`,
    )
      .bind(q.id)
      .all<{ option_id: string; votes: number }>()

    let options: { id: string; label: string }[] = []
    options = validateKvJson(q.options_json, PollOptionArraySchema) ?? []

    pollBreakdown.push({
      questionId: q.id,
      prompt: q.prompt,
      kind: q.kind as QuestionBreakdown['kind'],
      options: options.map((o) => ({
        label: o.label,
        votes: voteRows.results?.find((v) => v.option_id === o.id)?.votes ?? 0,
      })),
    })
  }

  const bundle: SessionBundle = {
    sessionId,
    sessionTitle,
    closedAt: Date.now(),
    openResponses,
    pollBreakdown,
    similarSessionTitles: [], // skip Vectorize in background job to reduce latency
  }

  const input = toInsightsInput(bundle)
  if (input.openResponses.length === 0 && !input.pollBreakdown?.length) return

  // Reuse a previously-cached analysis (e.g. the host ran analyze before close) to
  // avoid a duplicate AI call; otherwise distil themes now and cache them.
  let themes: InsightTheme[]
  const cached = await readKvText(env.DECISIONS_KV, cacheKey)
  const cachedLabels = cached ? parseCachedThemeLabels(cached) : null
  if (cachedLabels && cachedLabels.length > 0) {
    themes = cachedLabels.map((theme) => ({ theme, count: 0, examples: [] }))
  } else {
    const result = await extractThemes(env.AI, input, MODEL)
    themes = result.themes
    const payload = {
      session_id: sessionId,
      generated_at: Date.now(),
      model: MODEL,
      themes: themes.map((t) => t.theme),
      follow_ups: [] as string[],
    }
    await writeKvJson(env.DECISIONS_KV, cacheKey, payload, { expirationTtl: INSIGHTS_SHARED_CACHE_TTL_SECONDS })
  }

  const nVotes =
    openResponses.length +
    pollBreakdown.reduce((sum, q) => sum + q.options.reduce((s, o) => s + o.votes, 0), 0)
  // Cheap, monotonic confidence proxy: more contributing responses → higher
  // confidence, clamped to [0, 1]. Zero when nothing distilled.
  const confidence = themes.length > 0 ? Math.min(1, Math.round((nVotes / 25) * 100) / 100) : 0

  // Upsert the session embedding tagged with team metadata (ADR-0045 §2) so the
  // Tier-2 cron can cluster recurring topics. Best-effort: a Vectorize failure
  // must not drop the insights_daily write.
  let embeddingRef = false
  try {
    embeddingRef = await upsertInsightsSessionVector(
      { AI: env.AI, DECISIONS_VECTORIZE: env.DECISIONS_VECTORIZE },
      {
        sessionId,
        sessionTitle,
        themeCount: themes.length,
        teamId: opts.teamId ?? null,
        closedAt: bundle.closedAt,
      },
    )
  } catch (vecErr) {
    logEvent({ event: 'insights.precompute.vectorize_skip', sessionId, error: String(vecErr) })
  }

  // Persist the per-session aggregate. Idempotent on (session_id, day).
  await upsertInsightsDaily(env.DB, {
    id: ulid(),
    session_id: sessionId,
    team_id: opts.teamId ?? null,
    day: new Date(bundle.closedAt).toISOString().slice(0, 10),
    themes_json: JSON.stringify(themes),
    confidence,
    n_votes: nVotes,
    embedding_ref: embeddingRef,
    computed_at: Date.now(),
  })

  writeEvent(env.METRICS_AE, {
    name: 'insight.aggregated',
    sessionId,
    teamId: opts.teamId ?? undefined,
    plan: opts.plan,
    count: themes.length,
    value: confidence,
    traceId: opts.traceId,
  })

  logEvent({ event: 'insights.precompute.ok', sessionId, theme_count: themes.length, embedding_ref: embeddingRef })
}

function isPlanTier(value: unknown): value is PlanTier {
  return value === 'free' || value === 'starter' || value === 'team'
}

/** Extract theme labels from a cached precompute/analyze payload (`{ themes: string[] }`). */
function parseCachedThemeLabels(raw: string): string[] | null {
  const parsed = decodeKvJson(raw, CachedThemeLabelsSchema)
  return parsed?.themes ?? null
}

// SHA-256 hex of the grounding text — used to detect repeated refines and
// short-circuit with cached results.
export async function hashGrounding(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

