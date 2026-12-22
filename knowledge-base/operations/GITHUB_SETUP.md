---
id: DEVOPS-GITHUB-SETUP-01
type: operations
status: active
created: 2026-12-04
---

# GitHub setup — security, environments, secrets

What must be configured in the GitHub repository (`SolarnodeCC/Qesto`, **public**)
for CI, deploys and the KB/help sync to work and to be safe. Derived from the
workflows in `.github/workflows/` and the 2026-11 go-live review (PR #1011).

> These settings live in GitHub, not in the repo. Re-check them after any
> workflow change that adds a `secrets.*`, `vars.*` or `environment:` reference.

## 1. Environments

| Environment | Protection | Branches | Used by |
|---|---|---|---|
| `production` | Required reviewers | `main` only | `ci.yml` → `build · deploy` |
| `automation` | No reviewers | `main` only | `kb-sync-on-merge.yml`, `help-sync-on-merge.yml`, `vectorize-health.yml` |

`automation` exists so the sync jobs get their own narrowly scoped Cloudflare
token without inheriting the deploy token or needing a deploy approval. Before
2026-12 these jobs ran without an environment, could not see the token scoped
to `production`, and the KB index went ~175 days without an update.

### `production` secrets

| Secret | Required | Purpose |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | yes | Worker + Pages deploy, Pages config drift check. Scopes: Workers Scripts Edit, Pages Edit, D1/KV/Queues/Vectorize Read, Account Read |
| `CLOUDFLARE_ACCOUNT_ID` | yes | deploy |
| `SUPERUSER_EMAIL` | yes | baked into the SPA build as `VITE_SUPERUSER_EMAIL` |
| `CHECKOUT_URL` | yes | baked into the SPA build as `VITE_CHECKOUT_URL` |
| `CLOUDFLARE_ZONE_ID` | recommended | purge of the HTML shell after deploy (skipped with a warning when unset) |
| `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET` | optional | only if deploy previews are behind Cloudflare Access |

### `automation` secrets

| Secret | Required | Purpose |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | yes | **separate token**. Scopes: Workers AI Read, Vectorize Edit, D1 Edit, Account Read |
| `CLOUDFLARE_ACCOUNT_ID` | yes | |
| `CLOUDFLARE_D1_DATABASE_ID` | yes | `qesto_3_db` id (see `wrangler.toml`) |
| `KB_ADMIN_KEY` | yes | ≥ 32 chars; **must equal** the `KB_ADMIN_KEY` secret on the Cloudflare Pages project `qesto` (the KB upload goes to `https://qesto.cc/api/admin/kb-sync`) |
| `SLACK_WEBHOOK_URL` | optional | failure notifications |
| `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET` | optional | only if `/api/admin` is put behind Cloudflare Access |

## 2. Repository secrets / variables

| Name | Kind | Purpose |
|---|---|---|
| `COPILOT_GITHUB_TOKEN` | secret | `daily-repo-status` (gh-aw). Missing → that workflow fails daily at "Validate COPILOT_GITHUB_TOKEN". Set it or disable the workflow |
| `GH_AW_*` | variables | optional tuning for `daily-repo-status` |
| `LOAD_TEST_BASE_URL` | variable | optional; `nightly-perf` k6 job runs only when set. **Staging origin only — never production** |

Do not put deploy credentials at repository level: every workflow (including
future ones) could read them.

## 3. Code security (Settings → Code security)

- Dependabot alerts **on**, Dependabot security updates **on** (`.github/dependabot.yml` handles version updates).
- Secret scanning **on**, **push protection on** (free for public repos).
- Code scanning: the `codeql.yml` workflow is the source of truth — keep CodeQL **default setup off** to avoid duplicate analyses.
- Private vulnerability reporting **on** (`.github/SECURITY.md` points reporters there).

## 4. Branch protection / ruleset for `main`

Canonical published ruleset (verified facts + open Settings steps):  
[`deployment/GITHUB_BRANCH_PROTECTION.md`](./deployment/GITHUB_BRANCH_PROTECTION.md) (DD-31 / #903).

Summary of the intended configuration:

- Require a pull request; ≥ 1 approving review; require review from Code Owners (`.github/CODEOWNERS`); dismiss stale approvals on new commits.
- Required status checks (exact job `name:` strings — there is **no** job named `test`):
  - `quality-gates · audit`
  - `analyze · javascript-typescript`
  - `supply-chain security`
  - `jankurai audit` — **only after** the ratchet/score-floor split; see [`docs/branch-protection.md`](../../docs/branch-protection.md) (#612 / #875)
- Block force pushes and branch deletion.
- Solo maintainer: if admins must be able to bypass, make that an explicit ruleset bypass so it is visible in the audit log.
- Verify with `npm run check:branch-protection` (needs `gh auth` with permission to read protection rules; a `403` means “cannot verify”, not “unprotected”).

## 5. General and Actions settings

- **Allow auto-merge:** enable it if `dependabot-auto-merge.yml` should work. It enables auto-merge on Dependabot PRs and cannot while the setting is off. Otherwise remove that workflow.
- **Automatically delete head branches:** recommended.
- **Actions → Workflow permissions:** default `GITHUB_TOKEN` **read-only**. Workflows request write scopes per job.
- **Allow GitHub Actions to create and approve pull requests:** only if the Dependabot approve step is kept.
- **Fork pull request workflows:** require approval for outside collaborators (public repo).
- **Allowed actions:** restrict to pinned/verified actions (pins tracked in `.github/action-pins.env`).

## 6. Outside GitHub (Cloudflare) that the workflows depend on

Full dashboard record: [`deployment/CLOUDFLARE_DASHBOARD_STATE.md`](./deployment/CLOUDFLARE_DASHBOARD_STATE.md) (DD-20 / #893).

- Pages project `qesto` (serves `qesto.cc` + `/api`): production secrets include `JWT_SECRET`, `RESEND_API_KEY`, Google OAuth, etc. (names only in the dashboard-state doc).
- Worker `qesto-api` (DO, cron, queue consumer, Workflows, ratelimits): deployed from Actions via `scripts/deploy-api.mjs`. Workers Builds Git integration is **disabled**; Pages Git integration is still **enabled** and must be disconnected (#881) or production deploys twice.
- The Pages production config must match `wrangler.toml`. This is enforced in the deploy job by `scripts/check-pages-config-drift.mjs`.

## Verification

1. Run **KB Sync on Merge** and **Help Docs Sync on Merge** via *Re-run* or a docs change on `main`. Expect `N synced, 0 failed` and a green *KB health gate*.
2. Next daily cron: the KB watchdog logs `last embed 0d ago` and stops paging.
3. Next release: no `CLOUDFLARE_ZONE_ID` warning; *Check Pages config drift* is green.
4. `npm run check:branch-protection` lists the required checks.
