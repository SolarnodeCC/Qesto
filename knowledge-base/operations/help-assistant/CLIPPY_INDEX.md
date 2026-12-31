---
id: CLIPPY-INDEX
status: active
updated: 2026-09-17
---

# Clippy (help assistant) — documentation index

**Clippy** is the in-product RAG help assistant (Workers AI + Vectorize). Content and ops are split on purpose:

| Layer | Location |
|-------|----------|
| User-facing help corpus | [`../../help/`](../../help/) (articles synced into Vectorize) |
| API | [`HELP_ASSISTANT_API.md`](./HELP_ASSISTANT_API.md) |
| Deployment | [`HELP_ASSISTANT_DEPLOYMENT.md`](./HELP_ASSISTANT_DEPLOYMENT.md) |
| Vectorize index | [`../deployment/VECTORIZE_INDEX_SETUP.md`](../deployment/VECTORIZE_INDEX_SETUP.md) |
| Dimension standard (1024) | [`../deployment/VECTORIZE_DIM_FIX_2026-06.md`](../deployment/VECTORIZE_DIM_FIX_2026-06.md) |
| Runtime | `functions/api/routes/help/`, `functions/api/lib/help-rag.ts`, `help-vectorize.ts` |

## Security notes

- Help answers must stay grounded in indexed KB/help chunks; do not send raw user secrets to the model.
- Embedding model **must** match index dims (`HELP_EMBED_DIM = 1024`). Mismatch silently breaks retrieval.
- Sync credentials (`KB_SEARCH_SERVICE_KEY`) are secrets — CI only.
