---
id: CF-ACCESS-SETUP-POINTER
status: draft
updated: 2026-12-31
---

# Cloudflare Access setup — pointer (no invented policy)

> **Security-critical:** the historically linked Access policy document is not in git.
> **Do not invent allowlists, bypasses, or service-token procedures in documentation PRs.**

## Where Access is actually configured

1. Cloudflare Zero Trust dashboard — Access applications, policies, service tokens (staging ≠ production).
2. Staging bring-up: [`STAGING-PROVISIONING-GUIDE.md`](./STAGING-PROVISIONING-GUIDE.md), [`STAGING-QUICK-START.md`](./STAGING-QUICK-START.md).
3. Secrets: [`../../security/SECRET_ROTATION_POLICY.md`](../../security/SECRET_ROTATION_POLICY.md), [`.github/SECURITY.md`](../../../.github/SECURITY.md).

## Minimum expectations (non-exhaustive)

- No `Everyone` bypass on admin, KB-sync, or compliance admin surfaces.
- Separate staging vs production Access apps/policies.
- Break-glass accounts inventoried and time-bounded.
- Access policy changes require a security reviewer.

Open a security story for a full runbook; do not copy another tenant's policy.
