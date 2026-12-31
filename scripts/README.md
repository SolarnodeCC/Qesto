# `scripts/` — CI gates, sync, operator CLIs

Used by `just` lanes and GitHub Actions (`ops/ci/`).

## Security-relevant gates (baselines only move down)

| Script | Purpose |
|--------|---------|
| `check-ai-gateway.mjs` | Raw `AI.run` → `runAI()` (ADR-0068) |
| `check-d1-access.mjs` | Inline D1 in routes → repositories (ADR-0069) |
| `check-error-response.mjs` | Canonical `errorResponse()` (ADR-0070) |
| `check-kv-access.mjs` | KV allowlist |
| `check-pii-log.sh` | Block PII in logs |
| `check-compliance-claims.mjs` | Block unverified compliance claims |

Also run `just security` / `ops/ci/secret-scan.sh`.

## KB / Vectorize

- `kb:sync` / `kb-sync-cli.ts` — embed + upsert (CI on merge)
- `kb:health` — fail if index dims ≠ **1024**
- `sync-help-docs.ts` — Clippy / help corpus seed

See [`KB_SYNC_QUICK_START.md`](./KB_SYNC_QUICK_START.md) and [`REMEDIATION_PLAN.md`](../knowledge-base/quality/audits/REMEDIATION_PLAN.md).
