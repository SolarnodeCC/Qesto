# Cloudflare dashboard state (DD-20 / #893, DD-08 / #881)

**Purpose.** Production infrastructure is `wrangler.toml` **plus** state that lives
only in the Cloudflare dashboard (and, for deploys, GitHub Environments). A
dashboard-only change (e.g. re-enabling a Git integration branch filter) can ship
code with no PR and no review trail. This file is the reviewed record of that
state.

**Change control.** Changing any dashboard item below requires a PR that updates
this file first. CODEOWNERS routes `knowledge-base/operations/` for review.

**Last verified:** 2026-12-22 via Cloudflare API against account
`5546763229b35df670e33d9316d7f2e0` (names and flags only — never secret values).

Legend: ✅ verified from API / repository · ✍️ still dashboard-only / needs human
confirm · ⛔ open remediation tracked elsewhere.

---

## 1. Deploy topology (intended vs live)

```
GitHub push to main
  ├─► GitHub Actions `ci.yml` → job `quality-gates · audit`
  │     then job `build · deploy` (environment: production)
  │       1. scripts/deploy-api.mjs          → Worker `qesto-api`  (+ COMMIT_SHA)
  │       2. vite build + stamp-build-commit → Pages project `qesto`
  │       3. wrangler pages deploy dist
  │       4. HTML-shell cache purge (zone)
  │       5. check-pages-config-drift.mjs
  │       6. verify-deploy + health probes
  │
  └─► Cloudflare Pages Git integration (`qesto`)  ⛔ STILL ENABLED
        github:push on main + all preview branches → second Pages deploy
```

| Item | Live value | Source |
|---|---|---|
| Intended production deploy | GitHub Actions `ci.yml` → `environment: production` job: API first, then Pages | ✅ `.github/workflows/ci.yml` |
| Worker script | `qesto-api` (class `SessionRoom`, cron, queue consumer, Workflows, ratelimits) | ✅ `wrangler.toml` `name = "qesto-api"` |
| Pages project | `qesto` — domains `qesto.cc`, `qesto.pages.dev` | ✅ Cloudflare Pages API |
| Workers Builds Git integration (`qesto-api`) | **No active build config** — API `404` code 12040, zero triggers, zero builds/previews | ✅ Cloudflare Builds API |
| Workers Builds residual wiring | Build token still present: **“Qesto 2.0 deploy github”**; GitHub PRs can still show a check named `Workers Builds: qesto-api` even with no script config | ✅ Builds tokens API + PR checks on 2026-12-22 · ✍️ disconnect leftover GitHub↔Builds wiring so the check stops appearing |
| Pages Git integration (`qesto`) | **Enabled** — `source.type=github`, repo `SolarnodeCC/Qesto`, `production_branch=main`, `deployments_enabled=true`, `production_deployments_enabled=true`, `preview_deployment_setting=all` (preview deploys fire on every feature-branch push) | ✅ Cloudflare Pages API · ⛔ #881 |
| Pages build command (Git path) | `npm run build` → `dist/` | ✅ Pages `build_config` |
| Recent production deploy mix | Same `main` SHA produced both `github:push` **and** `ad_hoc` (wrangler from Actions) deployments | ✅ Pages deployments list · proves dual-deploy |
| `workers.dev` subdomain for `qesto-api` | **Disabled** (`enabled=false`, `previews_enabled=false`) — DD-28 / #900 | ✅ Workers subdomain API |
| `production` GitHub Environment | Referenced by `ci.yml`; secrets inventory in [`../GITHUB_SETUP.md`](../GITHUB_SETUP.md) | ✅ workflow · ✍️ confirm required reviewer / wait-timer in Settings → Environments |
| Named wrangler envs | `[env.dev]` only (`ENV=dev`, localhost URLs). **No `[env.staging]`** yet | ✅ `wrangler.toml` |

### ⛔ Manual Cloudflare steps still open (#881)

Until this is done, every push to `main` can deploy Pages **twice** (Actions + Git),
and Git-triggered builds skip the `environment: production` approval gate.

1. Cloudflare Dashboard → **Workers & Pages** → **qesto** → Settings → Builds &
   deployments → **Disconnect** the GitHub repository **or** set
   `production_deployments_enabled = false` and disable automatic production
   deploys (previews optional, but document any retained preview policy here).
2. Confirm Workers Builds for `qesto-api` has **no** script build configuration
   (API already reports none as of 2026-12-22). Do **not** re-enable it —
   production API deploys must go through `scripts/deploy-api.mjs` in the gated
   Actions job so `COMMIT_SHA` is stamped.
3. Remove leftover Workers Builds GitHub wiring: revoke or retire the
   **“Qesto 2.0 deploy github”** build token and disconnect the Cloudflare
   GitHub App check that still posts `Workers Builds: qesto-api` on PRs despite
   the empty trigger list — otherwise reviews keep seeing a phantom deploy check.
4. Update the table above and bump **Last verified**.

---

## 2. Runtime split (Pages vs Worker)

Production traffic on `https://qesto.cc` is served by the **Pages** project
`qesto` (SPA + `functions/` Pages Functions bundle). The **Worker** `qesto-api`
owns Durable Object class storage, cron, queue consumer, Workflows, and the
Workers Rate Limiting API bindings.

| Concern | Authoritative surface |
|---|---|
| HTTP `/api/*` for browsers on `qesto.cc` | Pages Functions (`functions/`) |
| `SessionRoom` DO + WebSocket | Worker `qesto-api` (cross-script DO binding on Pages) |
| Cron / queue consumer / Workflows / `[[ratelimits]]` | Worker `qesto-api` only |
| Bindings + plain vars drift check | `npm run check:pages-drift` → `scripts/check-pages-config-drift.mjs` (CI deploy job) |

`wrangler.toml` configures the Worker. Pages production bindings/vars are
dashboard state and must stay aligned — the drift check fails the deploy job when
they diverge.

---

## 3. Feature / integration flags (production)

Verified plain-text flags (Worker bindings; Pages mirrors the same names for the
HTTP plane). Code for Stripe/SAML/etc. exists in-repo; **runtime enablement** is
what matters for “is this live?”.

| Flag | Live | Meaning |
|---|---|---|
| `RESEND_API_KEY` / `RESEND_FROM` | secret set · `Qesto <login@qesto.cc>` | **Email active** (magic links, transactional) |
| `STRIPE_PAYMENTS_ENABLED` | `false` | Stripe code present; payments **not** live |
| `SAML_SSO_ENABLED` | `false` | SAML routes present; SSO **not** live |
| `SAML_SIGNATURE_VERIFY_ENABLED` | `false` | Signature gate off while SSO off (#911) |
| `INTEGRATION_ENABLED` | `true` | Integration framework on |
| `REDDIT_INTEGRATION_ENABLED` / `YOUTUBE_INTEGRATION_ENABLED` | `false` | Provider off |
| `ATOMIC_RATE_LIMIT_ENABLED` | `false` | `[[ratelimits]]` bindings present but inert |
| `RATE_LIMIT_FAIL_CLOSED` | `true` | App-layer limiter fails closed |
| `EMAIL_VERIFICATION_ENFORCED` | `true` | |
| `MFA_STEP_UP_ENFORCED` | `true` | |
| `ADMIN_MFA_REQUIRED` | `false` | |
| `BREACHED_PASSWORD_CHECK` | `hibp` | |
| `COMMIT_SHA` (Worker) | stamped short SHA on Actions deploy | |
| `COMMIT_SHA` (Pages) | still `"dev"` on the Pages env var plane | ⛔ stamp script covers Functions bundle; confirm dashboard var does not override |

Do not document Stripe/SAML/Resend as unconditionally “production active” in
agent guides — gate on these flags (see `AGENTS.md` / `CLAUDE.md` stack notes).

---

## 4. Secret inventory (names only — never values)

### Pages project `qesto` (production env_vars with `type=secret_text`)

`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `JWT_SECRET`, `KB_SEARCH_SERVICE_KEY`,
`MARKETING_WEBHOOK_SECRET`, `RESEND_API_KEY`

### Worker `qesto-api` (additional secret bindings observed)

Includes the Pages set plus at least: `KB_ADMIN_KEY`, `Qesto_KB_SERVICE_KEY`
(and any rotated extras). Full optional catalogue from `functions/api/types/env.ts`
remains the naming source of truth for what *can* be set.

### CI (GitHub Environment secrets)

See [`../GITHUB_SETUP.md`](../GITHUB_SETUP.md) — `CLOUDFLARE_API_TOKEN`,
`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ZONE_ID`, `SUPERUSER_EMAIL`, `CHECKOUT_URL`,
automation-scoped tokens for KB/help sync.

> DD-41 (#913): any Cloudflare API token / Access service token / `KB_ADMIN_KEY`
> that was ever committed to documentation must be rotated; record the rotation
> date here: ✍️

---

## 5. Rate-limit namespaces (`[[ratelimits]]`)

Declared in `wrangler.toml`. Bindings are inert while
`ATOMIC_RATE_LIMIT_ENABLED = "false"`.

| Binding | namespace_id | `wrangler.toml` | Live Worker (2026-12-22) |
|---|---|---|---|
| `RL_API_KEY` | 1001 | 120 / 60s | 120 / 60s |
| `RL_EMBED_READ` | 1002 | 120 / 60s | 120 / 60s |
| `RL_EMBED_HANDSHAKE` | 1003 | 30 / 60s | 30 / 60s |
| `RL_JOIN` | 1004 | **20** / 60s | **240** / 60s ⛔ drift |
| `RL_PUBLIC_EVENT` | 1005 | 60 / 60s | 60 / 60s |
| `RL_WEBHOOK` | 1006 | 100 / 60s | 100 / 60s |
| `RL_AUTH_BURST` | 1007 | 5 / 60s | 5 / 60s |
| `RL_REPORT_BURST` | 1008 | 5 / 60s | 5 / 60s |
| `RL_KB_SEARCH` | 1009 | 60 / 60s | 60 / 60s |
| `RL_ADMIN_AUDIT_Q` | 1010 | 120 / 60s | 120 / 60s |
| `RL_AI_BURST` | 1011 | 10 / 60s | 10 / 60s |

`RL_JOIN` live limit does not match `wrangler.toml`. Reconcile in a follow-up
(prefer updating the Worker to the committed value, or commit the intentional
240 and re-verify). Do not change the live limit without updating this table.

---

## 6. Zone `qesto.cc` security settings

| Item | Live / status |
|---|---|
| Zone plan | Free Website |
| SSL | `strict` |
| Always Use HTTPS | `on` |
| Browser Integrity Check | `on` |
| Security level | `medium` |
| Legacy zone `waf` setting | `off` (Free plan; managed rulesets are separate) |
| Custom WAF / Bot Fight / zone rate-limit rules | ✍️ confirm in Dashboard → Security |
| Cloudflare Access in front of admin/preview | ✍️ (certs URL present on Worker; audience configured) |
| Notifications (Workers errors, Pages build failures) | ✍️ (#939) |
| Pages / Worker observability | Worker observability logs **enabled**; Logpush ✍️ (#942) |

---

## 7. Known gaps tracked elsewhere

| Gap | Tracker |
|---|---|
| Disable Pages Git production auto-deploy (dual deploy) | #881 (DD-08) |
| Register CI lanes as required status checks on `main` | #875 (DD-02), #903 (DD-31), [`GITHUB_BRANCH_PROTECTION.md`](./GITHUB_BRANCH_PROTECTION.md) |
| No `[env.staging]` bindings — previews can still talk to production data | #897 (DD-25) |
| Remove `apiIsLocal` CSRF heuristic once envs are real | follow-on to #893 (code change — not this docs PR) |
| Terraform/OpenTofu so drift becomes a diff | long-term |
| `RL_JOIN` wrangler vs live mismatch | this file §5 |

---

## 8. How to re-verify

```bash
# Pages project + Git source + recent deployment triggers
# (requires CLOUDFLARE_API_TOKEN with Pages Read)
curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects/qesto" \
  | jq '{source:.result.source, build:.result.build_config, prod_branch:.result.production_branch}'

# Workers Builds triggers for qesto-api (expect empty)
curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/builds/workers/qesto-api/triggers"

# Pages ↔ wrangler drift (CI already runs this on deploy)
npm run check:pages-drift
```

After any dashboard change: update this file in the same PR that documents the
intent, then bump **Last verified**.
