---
id: SECURITY-BASELINE
type: security
category: policy
status: active
version: 1.0
created: 2026-09-17
updated: 2026-09-17
tags:
  - security
  - baseline
  - audit
relates_to:
  - SECURITY_FULL
  - SECURITY_AUDIT_2026-08-12
---

# Security baseline (current)

**This is the single “what is true now” pointer for Qesto security posture.**  
Dated audit reports remain evidence; they are **not** competing current-state docs.

## Authoritative current documents

| Concern | Document |
|---------|----------|
| Policy & requirements | [`SECURITY_FULL.md`](./SECURITY_FULL.md) |
| Secrets rotation | [`SECRET_ROTATION_POLICY.md`](./SECRET_ROTATION_POLICY.md) |
| **Latest full-stack audit (remediated)** | [`SECURITY_AUDIT_2026-08-12.md`](./SECURITY_AUDIT_2026-08-12.md) — commit-referenced findings, regression tests in `tests/unit/security-audit-authz.test.ts` |
| Prior audit (superseded as current, retained as evidence) | [`SECURITY_AUDIT_2026-07-08.md`](./SECURITY_AUDIT_2026-07-08.md) |
| Pentest / AI-safety closeout | [`SEC_STUDIO_PROMPT_01_REVIEW.md`](./SEC_STUDIO_PROMPT_01_REVIEW.md), [`SEC_PEN5_01_RESULTS.md`](./SEC_PEN5_01_RESULTS.md) |
| Platform admin grant | [`../operations/security/RUNBOOK_PLATFORM_ADMIN_GRANT.md`](../operations/security/RUNBOOK_PLATFORM_ADMIN_GRANT.md) |
| GDPR DSR | [`GDPR_DATA_SUBJECT_RUNBOOK.md`](./GDPR_DATA_SUBJECT_RUNBOOK.md) |
| Incident / secrets | [`../operations/incidents/SECRET_RUNBOOK.md`](../operations/incidents/SECRET_RUNBOOK.md) |
| Disclosure process | [`.github/SECURITY.md`](../../.github/SECURITY.md) · [`.github/SECURITY_INCIDENT.md`](../../.github/SECURITY_INCIDENT.md) |

## Supersession map

| Snapshot | Role after 2026-09-17 |
|----------|------------------------|
| `SECURITY_AUDIT_2026-08-12.md` | **Current** technical baseline |
| `SECURITY_AUDIT_2026-07-08.md` | Historical; do not cite as current without checking 08-12 |
| `reviews/SECURITY_REVIEW_2026-06.md` | Historical review |
| `reviews/SECURITY_AUDIT_FINDINGS.md` | Historical findings log |
| `PHASE4_AUDIT.md` | Historical phase audit |
| `SECURITY_AUDIT_BACKLOG.md` | Work tracker — not a posture statement |

## Non-negotiable controls (summary)

1. Workers AI only; no third-party LLM API keys in repo.
2. Secrets only via Cloudflare secrets; never `wrangler.toml`.
3. Object-level authz on every tenant-scoped route (lesson: tournament IDOR, 2026-08-12).
4. Logout / revocation must treat the session **cookie** as primary credential.
5. CSRF Origin allowlist must not include `localhost` in **production**.
6. D1 queries parameterized; PII redacted in logs; Vectorize dims **1024** (bge-m3).
7. Platform admin ≠ team owner; grant via `platform_roles` / runbook only.

## Review rule

Any change to auth, DO protocol, webhooks, embed origins, or admin APIs requires a security reviewer and must not regress gates in `just security` / `ops/ci/secret-scan.sh`.
