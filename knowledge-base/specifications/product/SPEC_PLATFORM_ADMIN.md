---
id: SPEC-PLATFORM-ADMIN
status: active
updated: 2026-09-17
tags:
  - platformbeheer
  - admin
---

# Platform admin (Platformbeheer) — product spec (thin)

**UI:** [`src/pages/AdminDashboard.tsx`](../../../src/pages/AdminDashboard.tsx) at route `/admin`.  
**API:** `functions/api/routes/admin*` behind `adminMiddleware`.  
**Design kit:** [`../../governance/design-system/ui_kits/admin/`](../../governance/design-system/ui_kits/admin/)

## Purpose

Platform operators manage users, ops, analytics, and compliance admin surfaces. This is **not** team-owner settings.

## Access control (security-critical)

| Rule | Source of truth |
|------|-----------------|
| Platform admin stored in D1 `platform_roles` | [`RUNBOOK_PLATFORM_ADMIN_GRANT.md`](../../operations/security/RUNBOOK_PLATFORM_ADMIN_GRANT.md) |
| Team ownership never confers platform admin | same runbook (#586) |
| UI nav “Admin” when user email matches `VITE_SUPERUSER_EMAIL` | must match API `SUPERUSER_EMAIL` |
| `SEED_ADMIN_EMAIL` / superuser shortcuts | documented in SPEC_BACKEND ADM row — treat as break-glass, audit-logged |

## Related specs

- [`../domain/SPEC_FRONTEND.md`](../domain/SPEC_FRONTEND.md) — `/admin` route table
- [`../domain/SPEC_BACKEND.md`](../domain/SPEC_BACKEND.md) — `ADM` auth class
- [`../../security/SECURITY_BASELINE.md`](../../security/SECURITY_BASELINE.md)
