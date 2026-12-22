# Architecture (agent router)

Qesto is an edge-first real-time session platform on Cloudflare.

## Runtime

```
Browser ──HTTP──► Cloudflare Pages project `qesto` (Vite SPA in src/)
        ──API──► functions/api/ (Hono on Pages Functions at qesto.cc/api)
        ──WS───► SessionRoom Durable Object on Worker `qesto-api` (ENERGIZING / LIVE)
Worker `qesto-api` ──cron / queues / Workflows / ratelimits──► (wrangler.toml)
```

Deploy and dashboard-only Git integrations:
[`knowledge-base/operations/deployment/CLOUDFLARE_DASHBOARD_STATE.md`](../knowledge-base/operations/deployment/CLOUDFLARE_DASHBOARD_STATE.md).

## Session state machine

```
DRAFT ──start()──► ENERGIZING* ──transition_to_live()──► LIVE ──close()──► CLOSED
```

- **DRAFT**: REST only; DO does not exist.
- **ENERGIZING / LIVE**: WebSocket via DO; config changes use `ClientMessage` types.

## Storage

| Binding | Use |
|---------|-----|
| D1 (`DB`, `qesto_3_db`) | Durable relational truth (`migrations/`, `schema.sql`) |
| KV | Users, sessions, teams, templates, audit blobs |
| Vectorize | Decisions + KB embeddings |
| Workers AI | `c.env.AI.run()` only — no external LLM API keys in repo |

Integrations: Resend email is live; Stripe payments and SAML SSO are **code-complete but flag-gated off** in production (`STRIPE_PAYMENTS_ENABLED` / `SAML_SSO_ENABLED`).

## Deep references

- [knowledge-base/architecture/ARCHITECTURE.md](../knowledge-base/architecture/ARCHITECTURE.md)
- [knowledge-base/adr/](../knowledge-base/adr/)
- [CLAUDE.md](../CLAUDE.md)
