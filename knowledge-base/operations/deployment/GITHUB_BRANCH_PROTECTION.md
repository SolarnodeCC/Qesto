# GitHub branch protection / ruleset for `main` (DD-31 / #903, DD-02 / #875)

**Purpose.** Branch protection lives in GitHub Settings, not in git. DD-31 found
the repository claiming protection was off while the API reported
`main.protected === true`. This file is the published ruleset record so docs stop
disagreeing with reality.

**Change control.** Changing the live ruleset requires a PR updating this file
first (same convention as [`CLOUDFLARE_DASHBOARD_STATE.md`](./CLOUDFLARE_DASHBOARD_STATE.md)).

**Last verified:** 2026-12-22.

---

## 1. What is verified from the repository / public API

| Fact | Value | How |
|---|---|---|
| Default branch | `main` | GitHub API |
| Repository visibility | **public** | GitHub API (July 2026 audit said private — stale) |
| `main` protected flag | **`true`** | `GET /repos/SolarnodeCC/Qesto/branches/main` → `protected` |
| Classic protection rule detail | **Not readable** with the integration token used here (`403 Resource not accessible by integration`) | REST `…/branches/main/protection` |
| Repository rulesets list | **Empty array** via `GET /repos/…/rulesets` for this token | May mean no rulesets *or* insufficient `Administration` scope — treat as unverified |
| CODEOWNERS present | `.github/CODEOWNERS` → `@SolarnodeCC` | ✅ repo |
| Intended Environment gate | `ci.yml` `build · deploy` uses `environment: production` | ✅ workflow |

The July 2026 claim “`main` is unprotected” in
[`../security/GITHUB_INFRA_AUDIT_2026-07.md`](../security/GITHUB_INFRA_AUDIT_2026-07.md)
is **superseded**. Keep that file as a historical baseline; do not cite C1 as
current state.

---

## 2. Published intended ruleset (must match Settings → Branches / Rules)

This is the configuration the repository asserts. An account admin must confirm
each row in the GitHub UI and tick **Confirmed**.

### Branch / ruleset target: `main`

| Rule | Required value | Confirmed |
|---|---|---|
| Require a pull request before merging | on | ✍️ |
| Required approving reviews | ≥ 1 | ✍️ |
| Require review from Code Owners | on (honours `.github/CODEOWNERS`) | ✍️ |
| Dismiss stale pull request approvals when new commits are pushed | on | ✍️ |
| Require status checks to pass | on | ✍️ |
| Require branches to be up to date before merging | on (preferred) | ✍️ |
| Block force pushes | on | ✍️ |
| Block deletions | on | ✍️ |
| Allow specified actors to bypass (solo maintainer) | only if explicit and audited | ✍️ |

### Required status check contexts

Exact job `name:` strings from `.github/workflows/` (GitHub matches the check
**name**, not the workflow file name):

| Context | Workflow | Notes |
|---|---|---|
| `quality-gates · audit` | `ci.yml` | Must block merge (#875) |
| `analyze · javascript-typescript` | `codeql.yml` | GHAS enabled; `continue-on-error` removed (#972) |
| `supply-chain security` | `jankurai.yml` | Real exit codes after DD-02 |
| `jankurai audit` | `jankurai.yml` | ⛔ Do **not** require until ratchet-only / score floor is usable — see [`docs/branch-protection.md`](../../../docs/branch-protection.md) and #612 |
| `Playwright Tests` (workflow name) / job name as shown in Checks | `playwright.yml` | Add when PR-gating is intentional |

Historical docs sometimes listed a check named `test`. There is **no** job with
`name: test` in current workflows — do not require a phantom context.

### GitHub Environments (deploy / automation)

Documented in [`../GITHUB_SETUP.md`](../GITHUB_SETUP.md). Confirm:

| Environment | Protection | Confirmed |
|---|---|---|
| `production` | Required reviewer and/or wait timer; `main` only | ✍️ (#881) |
| `automation` | No deploy approval; narrowly scoped CF token | ✍️ |

---

## 3. Manual GitHub steps still open

Tracked so clickops is not a mystery:

1. **Publish / confirm the ruleset** in Settings → Rules (or Branches) so it
   matches §2; tick the Confirmed column and bump **Last verified**. (#903)
2. **Add required status checks** that already fail closed:
   `quality-gates · audit`, `analyze · javascript-typescript`,
   `supply-chain security`. (#875)
3. **Do not** make `jankurai audit` required until the gate is split or the
   score floor is reachable — otherwise every PR blocks. (#612, #614, docs in
   `docs/branch-protection.md`)
4. Confirm `production` Environment required reviewer / wait-timer. (#881)
5. Re-run `npm run check:branch-protection` with a token that can read
   protection rules (`repo` + administration as needed). Today a 403 means
   “cannot verify”, not “unprotected”.

---

## 4. Repository hygiene snapshot (DD-30 context)

Stale due-diligence text cited “43 branches, 27 open PRs”. As of **2026-12-22**:

| Metric | Live |
|---|---|
| Branches (API) | 2 (`main`, `feat/claude-framework-memory-workers-devtools`) |
| Open PRs | 0 |
| Open issues | 16 |

Do not copy the September 2026 branch/PR counts into current ops docs.

---

## 5. Related docs

- [`../GITHUB_SETUP.md`](../GITHUB_SETUP.md) — environments, secrets, code security toggles
- [`docs/branch-protection.md`](../../../docs/branch-protection.md) — jankurai required-check prerequisites
- [`CLOUDFLARE_DASHBOARD_STATE.md`](./CLOUDFLARE_DASHBOARD_STATE.md) — Cloudflare Git / deploy clickops
- [`../security/GITHUB_INFRA_AUDIT_2026-07.md`](../security/GITHUB_INFRA_AUDIT_2026-07.md) — historical audit (superseded findings marked)
