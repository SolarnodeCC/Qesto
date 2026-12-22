---
id: RUNBOOK-README
type: runbook
category: incident
status: active
version: 1.0
created: 2026-04-01
updated: 2026-05-11
tags:
  - incident-response
  - operations
  - procedures
relates_to:
  - OBSERVABILITY
---

# Operations, Deployment & Incident Response

Infrastructure checklists, deployment procedures, monitoring, and runbooks.

## Contents

- **deployment/** — Deployment bootstrap, staging, IndexNow, KB sync, DB migrations
- **help-assistant/** — Help assistant API and deployment
- **incidents/** — Runbooks, incident response, observability incidents
- **monitoring/** — Observability strategy, error patterns, analytics query archive

## Key Documents

- [CLOUDFLARE_DASHBOARD_STATE.md](./deployment/CLOUDFLARE_DASHBOARD_STATE.md) — Cloudflare Pages/Worker Git integrations, deploy path, open clickops (#893 / #881)
- [GITHUB_BRANCH_PROTECTION.md](./deployment/GITHUB_BRANCH_PROTECTION.md) — Published `main` ruleset + required checks (#903 / #875)
- [STAGING-QUICK-START.md](./deployment/STAGING-QUICK-START.md) — Staging environment quick start
- [STAGING-PROVISIONING-GUIDE.md](./deployment/STAGING-PROVISIONING-GUIDE.md) — Full staging provisioning
- [DEPLOY_BOOTSTRAP.md](./deployment/DEPLOY_BOOTSTRAP.md) — Getting started with infrastructure
- [INFRA_SPRINT_CHECKLIST.md](./deployment/INFRA_SPRINT_CHECKLIST.md) — Sprint infrastructure tasks
- [RUNBOOKS.md](./incidents/RUNBOOKS.md) — Standard operational procedures
- [SECRET_RUNBOOK.md](./incidents/SECRET_RUNBOOK.md) — Credential rotation and secrets management
- [GITHUB_SETUP.md](./GITHUB_SETUP.md) — GitHub environments, secrets, code security and branch protection
- [OBSERVABILITY.md](./monitoring/OBSERVABILITY.md) — Monitoring and observability setup
- [ERROR_PATTERNS.md](./monitoring/ERROR_PATTERNS.md) — Common error types and responses

---

**See**: [Main Knowledge Base](../README.md) | [Security](../security/)
