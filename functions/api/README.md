# `functions/api/` — Hono edge API

Authoritative HTTP API for Qesto on Cloudflare Pages Functions / Workers.

## Entry points

| Path | Role |
|------|------|
| [`app.ts`](./app.ts) | Hono app factory (`createApp()`), middleware, route mounts |
| Pages catch-all | `functions/[[path]].ts` / `[[route]].ts` → app |
| [`SessionRoom.ts`](./SessionRoom.ts) | Durable Object for ENERGIZING / LIVE WebSocket state |
| [`types.ts`](./types.ts) | `Env` bindings + shared API types |

Worker re-exports this app from [`worker/index.ts`](../../worker/index.ts).

## Layout

```
routes/          HTTP handlers
middleware/      auth, plan, CSRF, rate-limit, admin
services/        domain orchestration
repositories/    D1 access (ADR-0069)
lib/             AI gateway, KV, observability, embed tokens, help RAG
```

## Hard rules

1. **Workers AI only** — `c.env.AI` / `runAI()`; never external LLM API keys.
2. **Secrets** — never in `wrangler.toml`; use Cloudflare secrets.
3. **DRAFT vs LIVE** — DRAFT config via REST; ENERGIZING/LIVE via DO WebSocket.
4. **Multi-tenant** — every object route must authorize session/team access.
5. **Parameterized D1** — no string-concatenated SQL; prefer repositories.

## Surfaces

| Surface | Location |
|---------|----------|
| Embed widget (ADR-0050) | `routes/embed.ts`, `routes/embed-widget-v1.ts`, `lib/embed-token.ts` |
| Clippy / help RAG | `routes/help/`, `lib/help-*.ts` |
| Platform admin | `routes/admin*`, admin middleware — see [`SPEC_PLATFORM_ADMIN.md`](../../knowledge-base/specifications/product/SPEC_PLATFORM_ADMIN.md) |
| Ideate / events / federation / marketplace | matching `routes/*` |
| GDPR / compliance | `routes/gdpr.ts`, `routes/compliance*` |

## Docs

- [`ARCHITECTURE.md`](../../knowledge-base/architecture/ARCHITECTURE.md)
- [`SECURITY_BASELINE.md`](../../knowledge-base/security/SECURITY_BASELINE.md)
- [`REMEDIATION_PLAN.md`](../../knowledge-base/quality/audits/REMEDIATION_PLAN.md)
