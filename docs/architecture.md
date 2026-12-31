# Architecture (agent short path)

> **Canonical source of truth:** [`knowledge-base/architecture/ARCHITECTURE.md`](../knowledge-base/architecture/ARCHITECTURE.md).
> Edit the KB document when stack facts change. This file is a stable agent router only.

## Runtime (summary)

```
Browser ──HTTP──► Cloudflare Pages (Vite SPA in src/)
        ──API──► functions/api/ (Hono on Pages Functions)
        ──WS───► SessionRoom Durable Object (ENERGIZING / LIVE)
worker/ ──cron──► scheduled cleanup + TemplateGenerationWorkflow
```

## Session state machine

```
DRAFT ──start()──► ENERGIZING* ──transition_to_live()──► LIVE ──close()──► CLOSED
```

- **DRAFT**: REST only; Durable Object does not exist.
- **ENERGIZING / LIVE**: WebSocket via DO; config changes use `ClientMessage` types.

## Storage (bindings)

| Binding | Use |
|---------|-----|
| D1 (`DB`) | Relational truth (`migrations/`, `schema.sql`) |
| KV | Users, sessions, teams, templates, audit blobs |
| Vectorize | Decisions + help + KB embeddings (**1024-d**, `@cf/baai/bge-m3`) |
| Workers AI | `c.env.AI.run()` only — never external LLM API keys in repo |

## Deep references

- [ARCHITECTURE.md](../knowledge-base/architecture/ARCHITECTURE.md) — full system design
- [ADR index](../knowledge-base/adr/) — decisions
- [CLAUDE.md](../CLAUDE.md) — L1 agent context
- [boundaries.md](./boundaries.md) — layer ownership
- [SECURITY_BASELINE.md](../knowledge-base/security/SECURITY_BASELINE.md) — current security pointer
