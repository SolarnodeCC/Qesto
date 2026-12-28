# Qesto

Qesto is a real-time interactive session platform (Mentimeter-style). Teams create question-driven sessions (polls, rankings, consent votes, open questions), run them live via WebSocket, and surface AI-powered insights afterward.

- **Edge-first**: No cold starts, global low-latency via Cloudflare Workers + Durable Objects
- **Privacy-by-default**: Anonymity modes, GDPR consent log, no third-party AI calls (Workers AI only)
- **Multi-tenant**: Teams, roles (owner/member/viewer), plan-gated features (Stripe)

## Architecture

```
Browser ──HTTP──► Cloudflare Pages (static assets)
         ──API──► functions/api/app.ts  (Hono, edge)
         ──WS───► SessionRoom DO              (stateful realtime)

worker/  ──scheduled──► cleanup, cron triggers
```

### Stack
| Layer | Technology | Location |
|---|---|---|
| Frontend | React + TypeScript, Vite, Tailwind CSS v4 | `src/` |
| HTTP API | Hono on CF Pages Functions (`qesto` project serves `qesto.cc/api`) | `functions/api/` (entry also via `worker/index.ts`) |
| Worker | `qesto-api` — DO class, cron, queues, Workflows, `[[ratelimits]]` | `wrangler.toml`, `worker/` |
| Realtime | Durable Object `SessionRoom` | WS in ENERGIZING and LIVE states |
| DB | Cloudflare D1 (`DB`, database `qesto_3_db`) | `migrations/`, `schema.sql` |
| KV stores | USERS/SESSIONS/TEAMS/TEMPLATES/DECISIONS/AUDIT/ACTIONS_KV (+ more) | JSON blobs |
| AI | Workers AI through `runAI()` — **never** the Anthropic API | `lib/ai/ai-gateway.ts` |
| Email | Resend via `RESEND_API_KEY` — **active** in production | `lib/email.ts`, magic-link routes |
| Payments | Stripe (price IDs in `wrangler.toml [vars]`) — **`STRIPE_PAYMENTS_ENABLED=false`** until go-live | `billing.ts`, `stripe.ts` |
| Auth | Magic link (JWT) primary; SAML SSO **`SAML_SSO_ENABLED=false`** | `auth.ts`, `lib/saml.ts` |
| Vector | DECISIONS_VECTORIZE, HELP_VECTORIZE, KB_VECTORIZE (1024d, cosine, bge-m3) — model + dim constants in `lib/embedding-model.ts` | `lib/{insights,help}-vectorize.ts`, `services/kbSearchService.ts` |
| Embed | EMBED widget mint + public read planes, `EMBED_WIDGET_SECRET` HMAC token (ADR-0050) | `routes/embed.ts`, `routes/embed-widget-v1.ts`, `lib/embed-token.ts` |
| Deploy / clickops | Pages Git + Worker Builds + branch protection | [`knowledge-base/operations/deployment/CLOUDFLARE_DASHBOARD_STATE.md`](./knowledge-base/operations/deployment/CLOUDFLARE_DASHBOARD_STATE.md), [`GITHUB_BRANCH_PROTECTION.md`](./knowledge-base/operations/deployment/GITHUB_BRANCH_PROTECTION.md) |

### Key Code Patterns
```typescript
// Route modules export mountXRoutes(app); import and call them in functions/api/app.ts
app.get('/resource/:id', authMiddleware, planMiddleware, async (c: Context<{ Bindings: Env }>) => {
  return c.json({ ... })
})

// Workers AI: always the runAI() facade (lib/ai/ai-gateway.ts), never raw env.AI.run
const result = await runAI(c.env, '@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
  messages: [{ role: 'user', content: prompt }],
})

// KV: always the lib/kv.ts helpers, never env.X_KV.get/put directly
await writeKvJson(c.env.SESSIONS_KV, key, data, { expirationTtl: 86400 })
const data = await readKvJson<SessionData>(c.env.SESSIONS_KV, key)
```

### Context Hub (fetch before any integration)
```bash
chub get cloudflare/workers --lang js    # Workers, KV, DO, D1
chub get stripe/api --lang js            # Stripe billing
chub get stripe/payments --lang js       # Stripe checkout/webhooks
chub annotate --list                     # Qesto-specific annotations
chub annotate cloudflare/workers "finding"  # Add new annotation
```

## Hard Rules

1. **No `ANTHROPIC_API_KEY`** in product code — Workers AI only, called through `runAI()` (ADR-0068)
2. **Secrets never in `wrangler.toml`** — `wrangler pages secret put`
3. **`npm test` must pass** before every commit (Vitest)
4. **`npm run typecheck` must pass** — no TypeScript errors
5. **DRAFT state = REST, ENERGIZING and LIVE state = WebSocket via the Durable Object.** Never mix them; the DO does not exist in DRAFT. Details: [`session-lifecycle.md`](./.claude/rules/session-lifecycle.md)
6. **AI eval gate (REV-10):** changes to AI prompts, models, output schemas, or AI safety logic require `npm run test:eval` green with updated golden fixtures in `tests/eval/fixtures/` — a change with no eval evidence does not ship (baseline: [`/knowledge-base/operations/monitoring/AI_EVAL_BASELINE.md`](./knowledge-base/operations/monitoring/AI_EVAL_BASELINE.md))
7. **Documentation lives in [`/knowledge-base/`](./knowledge-base/README.md)**: specs in `specifications/domain/`, decisions in `adr/`, plus `architecture/`, `product/`, `operations/`
8. **Update this file** only for rules that apply everywhere; put file-specific rules in `.claude/rules/` and role knowledge in the matching skill
9. **No inline `<svg>` icons** — import from `lucide-react`. Details: [`frontend.md`](./.claude/rules/frontend.md)
10. **Design tokens over hardcoded hex; cards `rounded-xl`, buttons `rounded-lg`** (ADR-0071). Details: [`frontend.md`](./.claude/rules/frontend.md)
11. **Plan reads go through `effectivePlan` (ADR-0074).** In a request, gate features on `c.get('plan')`. Outside a request (cron, jobs, cached payloads), call `effectivePlan(env, stored)` from [`lib/free-access.ts`](./functions/api/lib/free-access.ts). Only billing and analytics read the stored tier (`c.get('plan_stored')`). Bypass register: [`ADR-0074`](./knowledge-base/adr/ADR-0074-temporary-free-access-promo.md)
12. **Never persist an auth token in localStorage, sessionStorage or `@capacitor/preferences`** (ADR-0042). The iOS shell uses the Keychain vault. Details: [`native-auth.md`](./.claude/rules/native-auth.md)

## Deployment
Production path is GitHub Actions `ci.yml` → `environment: production` (API Worker first, then Pages). Dashboard Git state and open clickops (#881): [`CLOUDFLARE_DASHBOARD_STATE.md`](./knowledge-base/operations/deployment/CLOUDFLARE_DASHBOARD_STATE.md).
```bash
npm run build
npm run deploy:api                                    # Worker qesto-api (+ COMMIT_SHA)
npx wrangler pages deploy dist --project-name=qesto   # Pages project qesto
```

## Planning

Qesto plans in **release trains** (`RT-YYYY-MM`), not sprints: 2–3 weeks, one major outcome,
40–60 pts, stories ≤ 13 pts, P0 before P1. A story is committed only when it has a row in
[`BACKLOG_ACTIVE.md`](./knowledge-base/product/backlog/BACKLOG_ACTIVE.md). Cadence contract:
[`RELEASE_TRAIN_MASTER.md`](./knowledge-base/product/planning/RELEASE_TRAIN_MASTER.md) (ADR-0067).
Shipped state: [`ROADMAP_FULL.md`](./knowledge-base/product/roadmap/ROADMAP_FULL.md). Ignore the
120–194 pt sprint figures in historical docs.

## Roles

- Role knowledge lives in `.claude/skills/<role>/SKILL.md` (for example `/backend-dev`, `/review`,
  `/security`); sub-agents in `.claude/agents/`. Catalogue and model tiers:
  [`.claude/README.md`](./.claude/README.md).
- Shared invariants: [`COMMON_RULES.md`](./.claude/skills/COMMON_RULES.md). Check
  [`HANDOFFS.md`](./.claude/skills/HANDOFFS.md) before handing work to another role.
- For conceptual questions, use the `kb_search` MCP tool and Read the returned `file_path`; if it is
  unavailable, start at [`knowledge-base/README.md`](./knowledge-base/README.md) and use Grep.
