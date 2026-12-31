# `worker/` — Cloudflare Worker entry + workflows

Shares the Hono API and hosts scheduled / workflow work.

| File | Purpose |
|------|---------|
| [`index.ts`](./index.ts) | `fetch` → `createApp()`; cron (KB health, KV backup, marketing, pulse retention); queue consumer |
| [`TemplateGenerationWorkflow.ts`](./TemplateGenerationWorkflow.ts) | Async template / content generation workflow |

Re-exports `SessionRoom` and `TemplateGenerationWorkflow` for `wrangler.toml` bindings.

## Security / ops

- Cron jobs must not throw across sibling tasks.
- KB **sync** is CI (`kb:sync`), not in-Worker. The daily cron only **verifies** retrieval health (embeddings must be **1024-d** / bge-m3).
- Marketing crons handle OAuth tokens — never log tokens; treat refresh failures as security-relevant.

## Docs

- [`functions/api/README.md`](../functions/api/README.md)
- [`VECTORIZE_DIM_FIX_2026-06.md`](../knowledge-base/operations/deployment/VECTORIZE_DIM_FIX_2026-06.md)
