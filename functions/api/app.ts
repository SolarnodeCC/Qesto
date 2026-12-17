import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { mountAuthRoutes } from './routes/auth'
import { mountSessionRoutes } from './routes/sessions'
import { mountBillingRoutes } from './routes/billing'
import { mountStripeWebhookRoutes } from './routes/billing-webhooks'
import { mountInsightsRoutes } from './routes/insights'
import { mountAdminRoutes } from './routes/admin'
import { mountMarketingRoutes } from './routes/marketing'
import { mountEnergizerRoutes } from './routes/energizers'
import { mountTownhallRoutes } from './routes/townhall'
import { mountGamificationRoutes } from './routes/gamification'
import { mountAIInsightsRoutes } from './routes/ai-insights'
import { mountTemplateRoutes } from './routes/templates'
import { mountTeamRoutes } from './routes/teams'
import { mountHelpRoutes } from './routes/help'
import { mountUserRoutes } from './routes/users'
import { mountKnowledgeBaseRoutes } from './routes/knowledge-base'
import { mountIntegrationRoutes } from './routes/integrations'
import { mountGdprRoutes } from './routes/gdpr'
import { mountTournamentRoutes } from './routes/tournaments'
import { mountLdapRoutes } from './routes/ldap'
import { mountOrganizationRoutes } from './routes/organizations'
import { mountAgentGroundingRoutes } from './routes/agent-grounding'
import { mountPlatformRoutes } from './routes/platform'
import { mountFederationRoutes } from './routes/federation'
import { mountScimRoutes } from './routes/scim'
import { mountAgentCoachRoutes } from './routes/agent-coach'
import { mountCustomActionRoutes } from './routes/custom-actions'
import { mountPwaPushRoutes } from './routes/pwa-push'
import { mountNativePushRoutes } from './routes/native-push'
import { mountMarketplaceConnectRoutes } from './routes/marketplace-connect'
import { mountMarketplaceListingRoutes } from './routes/marketplace-listings'
import { mountTeamInsightsRoutes } from './routes/team-insights'
import { resolveCommit } from './lib/build-info'
import { mountPulseRoutes } from './routes/pulse'
import { mountAgentDefinitionRoutes } from './routes/agent-definitions'
import { mountTeamWorkspaceRoutes } from './routes/team-workspaces'
import { mountStageSessionRoutes } from './routes/stage-sessions'
import { mountPublicEventAgendaRoutes, mountTeamEventAgendaRoutes } from './routes/event-agenda'
import { mountPublicEventSuiteRoutes, mountTeamEventSuiteRoutes } from './routes/event-suite'
import { mountTeamEventPresenterRoutes } from './routes/event-presenter'
import { mountIdeateSessionRoutes } from './routes/ideate-sessions'
import { mountRetroSessionRoutes } from './routes/retro-sessions'
import { mountDeliberateSessionRoutes } from './routes/deliberate-sessions'
import { mountCaptionRoutes } from './routes/captions'
import { mountEmbedRoutes } from './routes/embed'
import { mountEmbedWidgetV1Routes } from './routes/embed-widget-v1'
import { mountCopilotContextRoutes } from './routes/copilot-context'
import { mountLearnRoutes } from './routes/learn'
import { mountSovereignRoutes } from './routes/sovereign'
import { mountStudioRoutes } from './routes/studio'
import { mountStudioLibraryRoutes } from './routes/studio-library'
import { mountZoomEmbedRoutes } from './routes/zoom-embed'
import { mountDeveloperPortalRoutes } from './routes/developer-portal'
import { mountTenantCostRoutes } from './routes/tenant-cost'
import { mountResidencyRoutes } from './routes/residency'
import { mountTenantNamespaceRoutes } from './routes/tenant-namespace'
import { mountForensicsRoutes } from './routes/forensics'
import { mountBreachRoutes } from './routes/breach'
import { mountReportContentRoutes } from './routes/report-content'
import { mountClientErrorRoutes } from './routes/client-errors'
import { mountApiKeyRoutes } from './routes/api-keys'
import { mountPublicApiV1Routes } from './routes/public-api-v1'
import { mountPublicApiV2Routes } from './routes/public-api-v2'
import { mountPublicApiV3Routes } from './routes/public-api-v3'
import { mountWorkflowRoutes } from './routes/workflows'
import { mountComplianceRoutes } from './routes/compliance'
import { mountPartnerPortalRoutes } from './routes/partner-portal'
import { mountMultiRegionAdminRoutes } from './routes/multi-region-admin'
import { mountPhase2HealthRoutes } from './routes/admin/phase2-health'
import { mountWebhookTemplateRoutes } from './routes/webhook-templates'
import { mountPartnerAppRoutes } from './routes/partner-apps'
import { mountWebhookAdminRoutes } from './routes/webhook-admin'
import { mountPartnerMarketplaceRoutes } from './routes/partner-marketplace'
import { mountPartnerSlaRoutes } from './routes/partner-sla'
import { mountPartnerBrandingRoutes } from './routes/partner-branding'
import { mountComplianceAdminRoutes } from './routes/compliance-admin'
import { mountWebhookRoutes } from './routes/webhooks'
import { mountMarketingWebhookRoutes } from './routes/webhooks-marketing'
import { mountMarketingTemplateRoutes } from './routes/templates-marketing'
import { mountSeoRoutes } from './routes/seo-sitemap'
import { mountOgImageRoutes } from './routes/og-image'
import { authMiddleware, softAuthMiddleware, type AuthVariables } from './middleware/auth'
import { csrfMiddleware } from './middleware/csrf'
import type { PlanVariables } from './middleware/plan'
import type { AdminVariables } from './middleware/admin'
import { platformAdminGuard, type RbacVariables } from './middleware/rbac'
import { loggerMiddleware } from './middleware/logger'
import { rateLimit } from './middleware/rate-limit'
import { writeEvent } from './lib/observability'
import { parseTraceHeaders } from './lib/distributed-trace'
import { securityHeadersMiddleware } from './middleware/security-headers'
import { sanitizeError } from './lib/error-handler'
import { safeLogContext } from './lib/log'
import { alertCritical } from './lib/alerts'
import { isBearerOnlyShellOrigin, isNativeShellOrigin, normaliseOrigin, resolveExpectedOrigin } from './lib/origin'
import { initCircuitBreakers } from './lib/resilience/circuit-breaker'
import { getMultiRegionRoutingSnapshot } from './lib/multi-region'
import { summarizePlatformBindings } from './lib/platform-bindings'
import type { Env } from './types'
import { getFlag } from './lib/flags'
import { readKvText } from './lib/kv'

type Vars = AuthVariables & PlanVariables & Partial<AdminVariables> & Partial<RbacVariables> & {
  parent_trace_id?: string
}

/**
 * DD-08 — real liveness probes for the three bindings the deploy gate names.
 *
 * Each probe is the cheapest call that proves the binding actually answers, and
 * each is individually guarded so one degraded dependency reports as degraded
 * rather than throwing and turning the whole health endpoint into a 500.
 */
export type HealthChecks = { d1: string; kv: string; do: string }

async function probeDependencies(env: Env): Promise<HealthChecks> {
  const settle = async (fn: () => Promise<unknown>): Promise<string> => {
    try {
      await fn()
      return 'ok'
    } catch (err) {
      return `error: ${err instanceof Error ? err.name : 'unknown'}`
    }
  }

  const [d1, kv, durableObject] = await Promise.all([
    env.DB ? settle(() => env.DB.prepare('SELECT 1').first()) : Promise.resolve('unconfigured'),
    env.ACTIONS_KV
      // Through lib/kv.ts like every other KV read (ADR-0068 ratchet) — the
      // wrapper still performs a real round-trip, so it probes the binding.
      ? settle(() => readKvText(env.ACTIONS_KV!, 'health:probe'))
      : Promise.resolve('unconfigured'),
    env.SESSION_ROOM
      ? settle(async () => {
          // Addressing the stub proves the binding resolves without creating or
          // waking a real session room.
          env.SESSION_ROOM.idFromName('health-probe')
        })
      : Promise.resolve('unconfigured'),
  ])

  return { d1, kv, do: durableObject }
}

export function createApp() {
  const app = new Hono<{ Bindings: Env; Variables: Vars }>()

  // ──────────────────────────────────────────────────────────────────────────
  // Middleware stack (order matters — SPEC_BACKEND.md)
  // trace-id → CORS → error envelope → (rate-limit) → (auth) → routes
  // ──────────────────────────────────────────────────────────────────────────

  app.use('*', async (c, next) => {
    const { trace_id, parent_trace_id } = parseTraceHeaders((name) => c.req.header(name))
    c.set('trace_id', trace_id)
    if (parent_trace_id) {
      c.set('parent_trace_id', parent_trace_id)
      c.header('x-parent-trace-id', parent_trace_id)
    }
    c.header('x-trace-id', trace_id)
    c.header('x-qesto-api-commit', resolveCommit(c.env))
    // Wire circuit breakers with KV — idempotent, runs once per isolate.
    const cbKv =
      getFlag(c.env, 'CIRCUIT_BREAKER_ENABLED') && c.env.CIRCUIT_BREAKER_KV
        ? c.env.CIRCUIT_BREAKER_KV
        : c.env.ACTIONS_KV
    initCircuitBreakers(cbKv, c.env.ENV ?? 'production')
    await next()
  })

  const CORS_ALLOW_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS']
  const CORS_ALLOW_HEADERS = ['content-type', 'authorization', 'x-trace-id', 'x-parent-trace-id', 'idempotency-key', 'x-qesto-client']
  const credentialedCors = cors({
    origin: (origin, c) => {
      const allowed = resolveExpectedOrigin(c.env, c.req.url)
      if (!origin) return null
      if (origin === allowed) return origin
      // Same-origin (e.g. a Pages preview calling its own co-located
      // Functions). DD-25 (#897): no `*.qesto.pages.dev` wildcard — a preview
      // must never be a trusted credentialed origin against production.
      if (origin === normaliseOrigin(c.req.url)) return origin
      // Capacitor iOS shell (capacitor://localhost) — ADR-0042 amendment.
      if (isNativeShellOrigin(origin)) return origin
      // Allow localhost in dev (Vite dev server).
      if (c.env.ENV === 'dev' && origin.startsWith('http://localhost:')) return origin
      return null
    },
    allowMethods: CORS_ALLOW_METHODS,
    allowHeaders: CORS_ALLOW_HEADERS,
    credentials: true,
    maxAge: 600,
  })
  // Android Capacitor shell (https://localhost) — ADR-0042 amendment
  // "Android shell origin: Bearer-only". Browsers produce the same origin for a
  // local HTTPS dev server, so it is echoed WITHOUT Access-Control-Allow-
  // Credentials: the shell reads responses to its Bearer requests, while a
  // browser page on that origin cannot read cookie-authenticated responses.
  const bearerOnlyCors = cors({
    origin: (origin) => (isBearerOnlyShellOrigin(origin) ? origin : null),
    allowMethods: CORS_ALLOW_METHODS,
    allowHeaders: CORS_ALLOW_HEADERS,
    credentials: false,
    maxAge: 600,
  })
  app.use('*', (c, next) => {
    const origin = c.req.header('origin')
    // A locally served API whose own origin is https://localhost keeps the
    // normal same-origin credentialed rule.
    const isBearerOnly =
      isBearerOnlyShellOrigin(origin) &&
      normaliseOrigin(origin) !== resolveExpectedOrigin(c.env, c.req.url) &&
      normaliseOrigin(origin) !== normaliseOrigin(c.req.url)
    return isBearerOnly ? bearerOnlyCors(c, next) : credentialedCors(c, next)
  })

  app.use('*', securityHeadersMiddleware)

  // Structured JSON log line per request (silent in dev).
  app.use('*', loggerMiddleware)

  // CSRF defense-in-depth: reject cross-origin state-changing requests. Runs
  // AFTER the CORS handler so the CORS response for OPTIONS preflight is
  // preserved, and BEFORE auth so attacker requests never touch route logic.
  app.use('*', csrfMiddleware)

  // Per-route rate limits (ADR-0073 — Tier A profile / Tier B dual-layer).
  app.use(
    '/api/auth/request',
    rateLimit<Vars>({
      burst: 'auth_burst',
      sustained: { max: 5, windowSeconds: 600, prefix: 'mw-auth' },
      profileLabel: 'auth',
    }),
  )
  app.use('/api/sessions', async (c, next) => {
    if (c.req.method === 'POST') {
      // Sustained-only (no dedicated session-create burst binding).
      return rateLimit<Vars>({
        sustained: { max: 30, windowSeconds: 3600, prefix: 'mw-session-create' },
        profileLabel: 'session_create',
      })(c, next)
    }
    await next()
  })
  app.use('/api/sessions/by-code/:code', rateLimit<Vars>({ profile: 'join' }))
  // Critical fix: agenda/feed were mis-tagged as `join` with limit 60 — use public_event.
  app.use('/api/events/:code/agenda', rateLimit<Vars>({ profile: 'public_event' }))
  app.use('/api/events/:code/feed', rateLimit<Vars>({ profile: 'public_event' }))
  // DSA Art. 16 — 5 per 10 min sustained + burst shield
  app.use(
    '/api/report-content',
    rateLimit<Vars>({
      burst: 'report_burst',
      sustained: { max: 5, windowSeconds: 600, prefix: 'mw-report' },
      profileLabel: 'report_content',
    }),
  )

  // Browser crash telemetry — public, so bound it per IP.
  app.use(
    '/api/client-errors',
    rateLimit<Vars>({
      sustained: { max: 30, windowSeconds: 600, prefix: 'mw-client-errors' },
      profileLabel: 'client_errors',
    }),
  )

  // Stripe webhook — public endpoint with signature verification (no user auth)
  mountStripeWebhookRoutes(app)
  // DSA Art. 16 — public illegal content notice & action mechanism (no auth required)
  mountReportContentRoutes(app)
  // Public browser crash telemetry (rate-limited above; no auth by design).
  mountClientErrorRoutes(app)
  mountPublicEventAgendaRoutes(app)
  mountPublicEventSuiteRoutes(app)

  mountPublicApiV1Routes(app)
  mountPublicApiV2Routes(app)
  mountPublicApiV3Routes(app)
  mountPlatformRoutes(app)
  mountDeveloperPortalRoutes(app)
  mountScimRoutes(app)

  // Populate the authenticated principal BEFORE the platform-admin guard so it
  // can actually see it. `authMiddleware` runs inside the feature sub-apps
  // mounted below (after this point), so without this non-rejecting pass the
  // guard would execute before any auth and see every request as anonymous. This pass never rejects — the strict authMiddleware
  // in each sub-app remains the control that enforces authentication — and is
  // idempotent, so the JWT is verified once per request.
  app.use('/api/*', softAuthMiddleware)

  // DD-07: platform-admin guard for /api/admin/*. Every other route authorizes
  // in-route (requireTeamPermission / requireSessionAccess / adminMiddleware);
  // see middleware/rbac.ts and tests/unit/route-authorization-coverage.test.ts.
  app.use('/api/*', platformAdminGuard)

  app.onError((err, c) => {
    const trace_id = c.get('trace_id') ?? 'unknown'
    const maybeStatus = (err as unknown as { status?: number }).status
    const status = typeof maybeStatus === 'number' ? maybeStatus : 500
    const route = c.req.path

    // Structured error log (PII-sanitized) with request id, route, and stack.
    safeLogContext(err, {
      traceId: trace_id,
      route,
      errorClass: err instanceof Error ? err.name : 'UnknownError',
      statusCode: status,
      ...(err instanceof Error && err.stack ? { stack: err.stack } : {}),
    })

    // Fire analytics event for 5xx errors only; 4xx client errors are noise.
    if (status >= 500 && c.env?.METRICS_AE) {
      writeEvent(c.env.METRICS_AE, {
        name: 'error.api',
        traceId: trace_id,
      })
    }
    // Page ops on unhandled 5xx (no-op when ALERT_WEBHOOK_URL / SENTRY_DSN unset).
    // Guard executionCtx: Hono throws "This context has no ExecutionContext" in
    // app.request() unit/integration tests that don't pass a full Worker ctx.
    if (status >= 500) {
      const page = alertCritical(
        c.env,
        route,
        err instanceof Error ? err.name : 'UnhandledError',
        {
          traceId: trace_id,
          route,
          errorClass: err instanceof Error ? err.name : 'UnhandledError',
          details: { status },
        },
      )
      try {
        c.executionCtx.waitUntil(page)
      } catch {
        void page
      }
    }
    const sanitized = sanitizeError(err, c.env?.ENV, status)
    const code = status === 401
      ? 'unauthenticated'
      : status === 403
        ? 'forbidden'
        : status === 404
          ? 'not_found'
          : status === 409
            ? 'conflict'
            : status === 429
              ? 'rate_limited'
              : sanitized.code
    return c.json(
      {
        ok: false,
        error: {
          code,
          message: sanitized.message,
        },
        trace_id,
      },
      status as 400 | 401 | 403 | 404 | 409 | 429 | 500 | 502 | 503,
    )
  })

  app.notFound((c) =>
    c.json(
      { ok: false, error: { code: 'not_found', message: 'Route not found' }, trace_id: c.get('trace_id') ?? 'unknown' },
      404,
    ),
  )

  // Public deploy/version probe for parity checks.
  app.get('/api/version', (c) =>
    c.json({
      ok: true,
      data: {
        env: c.env.ENV,
        commit: resolveCommit(c.env),
      },
      trace_id: c.get('trace_id')!,
    }),
  )

  // Health — no auth, cheap, always on.
  //
  // DD-08: the post-deploy verification in ci.yml reads `.data.checks.{d1,kv,do}`
  // from this endpoint. It previously read `.d1`/`.kv`/`.do`, which this handler
  // has never returned at any nesting level — so `jq` yielded null, the
  // comparison failed, and the deploy job's health step failed on EVERY release,
  // after the deploy and cache purge had already run. The step also verified
  // nothing about the dependencies it named. Both halves are fixed: the contract
  // is real probes, and tests/unit/health-contract.test.ts pins the shape so the
  // handler and the CI script cannot drift apart again.
  app.get('/api/admin/health', async (c) => {
    const colo = (c.req.raw as Request & { cf?: { colo?: string } }).cf?.colo ?? null
    const routing = await getMultiRegionRoutingSnapshot(c.env, colo)
    const checks = await probeDependencies(c.env)
    const bindings = summarizePlatformBindings(c.env)
    // `unconfigured` is a deployment-shape fact, not a runtime fault: it is the
    // normal state under Vitest and before bootstrap, and 503-ing on it would
    // make the endpoint useless everywhere but production. Only a binding that
    // exists and then FAILS is a degradation. The CI gate is stricter still — it
    // requires all three to be exactly 'ok', so a production deploy that loses a
    // binding is still caught there.
    const degraded = Object.values(checks).some((v) => v.startsWith('error'))
    return c.json(
      {
        ok: !degraded,
        data: {
          env: c.env.ENV,
          ts: Date.now(),
          region: colo,
          readRegion: routing.readRegion,
          writeRegion: routing.writeRegion,
          failoverActive: routing.failoverActive,
          multiRegion: routing.config,
          commit: resolveCommit(c.env),
          checks,
          // Binding/flag presence report (SESSION_ROOM, INSIGHTS_QUEUE,
          // INTEGRATION_ENABLED) for deploy smoke and operator audits. It is
          // informational: `checks` above stays the only thing that 503s.
          bindings,
          platformReady: bindings.ok,
        },
        trace_id: c.get('trace_id')!,
      },
      degraded ? 503 : 200,
    )
  })

  // Authenticated identity probe.
  app.get('/api/me', authMiddleware, (c) => {
    const user = c.get('user')
    return c.json({ ok: true, data: { id: user.sub, email: user.email }, trace_id: c.get('trace_id') })
  })

  // ── Route mount order matters (Hono v4) ────────────────────────────────────
  // Several sub-apps call app.use('*', authMiddleware) internally and mount at
  // the /api root. In Hono v4, middleware is evaluated in registration order:
  // routes registered AFTER a wildcard auth entry inherit it; routes registered
  // BEFORE are unaffected. PUBLIC routes must be mounted before the first
  // auth-middleware sub-app (mountEnergizerRoutes). See ARCH-HONO-01/02 in
  // BACKLOG_MASTER.md for the planned structural fix.
  //
  // Interim mitigation (2026-07-03 D1 incident): the duplicate registrations
  // made auth/plan middleware execute 8-9x per request, and each plan pass ran
  // its own `SELECT plan FROM users` — a ~10x D1 amplifier that turned a D1
  // storage-reset into 13s requests. authMiddleware/planMiddleware are now
  // idempotent per request (they short-circuit once `user`/`plan` is set), so
  // the amplification is neutralized. The deeper fix — removing the wildcard
  // app.use('*') calls and hoisting auth/plan to a single /api/* registration
  // with a public-route allowlist — remains ARCH-HONO-01/02.
  // ──────────────────────────────────────────────────────────────────────────
  mountAuthRoutes(app)
  mountSessionRoutes(app)
  mountTemplateRoutes(app)
  // ↓ PUBLIC routes — must stay above the auth-middleware sub-apps below
  // EMBED public read plane (ADR-0050): token-gated, NOT session-cookie auth —
  // must mount above the auth-middleware sub-apps so it never inherits a
  // wildcard authMiddleware. Its own widgetTokenMiddleware is the gate.
  mountEmbedWidgetV1Routes(app)
  mountMarketingTemplateRoutes(app)
  mountMarketingWebhookRoutes(app)
  mountSeoRoutes(app)
  mountOgImageRoutes(app)
  mountPartnerMarketplaceRoutes(app)
  mountPartnerSlaRoutes(app)
  // ↓ Auth-middleware sub-apps — inject app.use('*', authMiddleware) at /api/*
  mountTeamRoutes(app)
  mountBillingRoutes(app)
  mountInsightsRoutes(app)
  mountAdminRoutes(app)
  mountMarketingRoutes(app)
  mountMultiRegionAdminRoutes(app)
  mountPhase2HealthRoutes(app)
  mountEnergizerRoutes(app)
  mountTownhallRoutes(app)
  mountGamificationRoutes(app)
  mountAIInsightsRoutes(app)
  mountHelpRoutes(app)
  mountUserRoutes(app)
  mountGdprRoutes(app)
  mountKnowledgeBaseRoutes(app)
  mountIntegrationRoutes(app)
  mountWebhookRoutes(app)
  mountWebhookTemplateRoutes(app)
  mountWebhookAdminRoutes(app)
  mountPartnerAppRoutes(app)
  mountPartnerBrandingRoutes(app)
  mountComplianceAdminRoutes(app)
  mountTournamentRoutes(app)
  mountLdapRoutes(app)
  mountOrganizationRoutes(app)
  mountApiKeyRoutes(app)
  mountWorkflowRoutes(app)
  mountComplianceRoutes(app)
  mountPartnerPortalRoutes(app)
  mountAgentGroundingRoutes(app)
  mountFederationRoutes(app)
  mountTenantCostRoutes(app)
  mountResidencyRoutes(app)
  mountTenantNamespaceRoutes(app)
  mountForensicsRoutes(app)
  mountBreachRoutes(app)
  mountAgentCoachRoutes(app)
  mountCustomActionRoutes(app)
  mountPwaPushRoutes(app)
  mountNativePushRoutes(app)
  mountMarketplaceConnectRoutes(app)
  mountMarketplaceListingRoutes(app)
  mountTeamInsightsRoutes(app)
  mountPulseRoutes(app)
  mountAgentDefinitionRoutes(app)
  mountTeamWorkspaceRoutes(app)
  mountTeamEventAgendaRoutes(app)
  mountTeamEventSuiteRoutes(app)
  mountTeamEventPresenterRoutes(app)
  mountStageSessionRoutes(app)
  mountRetroSessionRoutes(app)
  mountIdeateSessionRoutes(app)
  mountDeliberateSessionRoutes(app)
  // CAPTIONS ingest plane (ADR-0051): presenter audio → ASR → MT → DO broadcast.
  // Team-tier (liveCaptions); the ONLY audio entry point; nothing persisted.
  mountCaptionRoutes(app)
  // EMBED authenticated mint plane (ADR-0050): host auth + planMiddleware +
  // embedWidgets entitlement. Mounts at /api/embed (the public read plane sits
  // under the deeper /api/embed/v1 prefix, registered above the auth sub-apps).
  mountEmbedRoutes(app)
  mountCopilotContextRoutes(app)
  mountLearnRoutes(app)
  mountSovereignRoutes(app)
  mountStudioRoutes(app)
  mountStudioLibraryRoutes(app)
  mountZoomEmbedRoutes(app)

  return app
}
