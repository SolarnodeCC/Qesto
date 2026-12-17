---
id: ADR-0075
title: Usage-Based Billing — Pay per Active Participant (replaces monthly host subscription)
status: proposed
date: 2026-12-17
deciders: product-owner, architect, backend, frontend, devops, security
relates_to:
  - BILL-04
  - ADR-0074-temporary-free-access-promo
  - ADR-0067-release-train-cadence
  - ADR-0069-route-service-repository-layering
  - ADR-0073-atomic-rate-limiting-workers-api
  - BACKLOG_ACTIVE
  - SPEC_PRODUCT
  - MARKET_TRENDS
tags:
  - billing
  - stripe
  - entitlements
  - metering
  - pricing
---

# ADR-0075: Usage-Based Billing — Pay per Active Participant

## Status

**Proposed** (2026-12-17). Analysis + decision record only; no product code has
changed. Implementation is tracked as the `BILL-USAGE-*` stories in
[`BACKLOG_ACTIVE.md`](../product/backlog/BACKLOG_ACTIVE.md). Everything ships
behind a new `USAGE_BILLING_ENABLED` flag, OFF by default.

## Problem

Qesto charges a **fixed monthly fee per host**: Pulse (`free`, €0), Signal
(`starter`, €29/month or €24/month billed annually) and Chorus (`team`, custom
annual contract). Each tier carries a monthly session quota and a per-session
participant cap. PO wants to move to **consumption pricing**: hosts pay for what
they actually use, billed afterwards, instead of a flat fee.

[`MARKET_TRENDS.md` §4](../product/research/MARKET_TRENDS.md) already records the
signal ("pay for what you use" over per-seat) and recommends leaning into
"pay per session, not per seat". This ADR turns that into an architecture.

### PO decisions captured (2026-12-17)

| Question | Decision |
|---|---|
| Billing unit | **Per participant per session** |
| Collection | **Postpaid**: usage metered and invoiced monthly in arrears on a card saved up front (Stripe Billing Meters) |
| Feature gating | **All features open** on the paid account; expensive features (AI insights, live captions) may get their own meter later; SAML SSO / enterprise stays a contract |

## Current state (code audit, 2026-12-17)

| Area | Today | Gap for usage billing |
|---|---|---|
| Checkout | [`routes/billing.ts`](../../functions/api/routes/billing.ts) `POST /api/billing/checkout` — `mode: 'subscription'`, fixed price × `seat_count`, monthly/annual | Needs a **metered** price (no quantity) and card capture |
| Price config | [`routes/billing-shared.ts`](../../functions/api/routes/billing-shared.ts) `catalogPricing()`, `tierFromPriceId()`; `STRIPE_STARTER_*_PRICE_ID`, `STRIPE_TEAM_ANNUAL_PRICE_ID` | New meter + metered price ids |
| Stripe client | [`lib/stripe-client.ts`](../../functions/api/lib/stripe-client.ts) — checkout, portal, invoices list, subscription cancel/update | No meter events, invoice preview, or meter event summaries |
| Webhooks | [`routes/billing-webhooks.ts`](../../functions/api/routes/billing-webhooks.ts) — checkout completed, subscription CRUD, `invoice.payment_failed` (audit only) | Postpaid needs a real dunning policy (`invoice.paid`, final failure → `free`) |
| Tiers | [`types/plan-quotas.ts`](../../functions/api/types/plan-quotas.ts) `free/starter/team`; `users.plan` has a **D1 CHECK** `IN ('free','starter','team')` (`schema.sql`) | New paid tier needs a CHECK change (SQLite = table rebuild) |
| Session quota | [`lib/quota.ts`](../../functions/api/lib/quota.ts) — sessions/month in KV, read-modify-write (not atomic); called from `sessions/crud.ts` and `sessions/wizard.ts` | Paid tier must not be session-capped |
| Participant cap | [`lib/session-room-ws-upgrade.ts`](../../functions/api/lib/session-room-ws-upgrade.ts) counts **concurrent** voter sockets against `maxParticipantsPerSession` | No count of **unique, active** participants per session |
| Usage records | None billable. Stubs only: [`lib/tenant-cost.ts`](../../functions/api/lib/tenant-cost.ts) (estimate), [`lib/api-usage.ts`](../../functions/api/lib/api-usage.ts) (24h KV counters), `countInsightsThisMonth` | Needs a durable, idempotent usage ledger |
| Session close | [`routes/sessions/lifecycle-close.ts`](../../functions/api/routes/sessions/lifecycle-close.ts) + DO `handleClose` in [`lib/session-room-rest.ts`](../../functions/api/lib/session-room-rest.ts) (idempotent replay) + hourly [`lib/stale-session-sweep.ts`](../../functions/api/lib/stale-session-sweep.ts) | Both close paths must emit exactly one usage record |
| Scheduling | Hourly cron `"0 * * * *"` already registered (`wrangler.toml` `[triggers]`, `worker/scheduled-jobs.ts`) | Reuse for the Stripe reporter |
| Payments switch | `STRIPE_PAYMENTS_ENABLED = "false"` (#942) | Very likely no live paying subscribers → migration of existing customers is small (**verify in the Stripe dashboard**) |
| Promo | ADR-0074 `effectivePlan()` in [`lib/free-access.ts`](../../functions/api/lib/free-access.ts); window ended 2026-12-12 | Usage under a promo-upgraded tier must never be billed |
| Frontend / copy | `src/pages/Pricing.tsx`, `src/config/plans.ts`, `src/pages/vs/compareData.ts`, `src/pages/Terms.tsx`, `src/pages/Legal.tsx`, `public/locales/*` (EN/NL/ES/DE/FR), [`help/billing.md`](../help/billing.md) | All describe per-host monthly pricing |

## Decision

### 1. Billable unit: active participant per session

One unit = **one distinct participant who performed at least one interaction**
in a session (vote, open answer, ranking, consent vote, Q&A question/upvote,
reaction, energizer submission). Participants who only open the join page or
watch are **not** billed.

Rationale: session codes are shareable, so counting every socket would let
bots, refreshes or a leaked code run up a host's bill. "Active" ties the charge
to delivered value and to the realtime cost we actually incur.

- Counted inside the `SessionRoom` DO as the cardinality of a per-session set of
  `voterId`s (DO storage, same lifetime as existing vote state). **Only the
  count leaves the DO** — the ledger never stores participant identities, so
  `zero_knowledge` and anonymity modes are unaffected.
- A reconnect with the same `voterId` is the same participant.
- The DO `/close` payload gains `activeParticipants: number`; the idempotent
  replay path returns the same number.

### 2. Paid tier `payg` replaces `starter`

| Tier | Brand | Billing | Limits | Features |
|---|---|---|---|---|
| `free` | Pulse | none, no card | unchanged: 5 sessions/month, 50 participants/session | unchanged |
| `payg` (new) | Signal | metered, monthly in arrears | no session quota; per-session safety cap (proposal 5 000) + host-set max participants | every flag in `featuresUnlocked` **except `samlSso`** |
| `team` | Chorus | annual contract (may itself include a metered component later) | unchanged | unchanged |

`starter` is retired: existing `starter` rows are migrated to `payg` (or left as
a grandfathered alias resolved to `payg` quotas — decided in `BILL-USAGE-TIER-01`).
`users.plan` CHECK must accept `payg`; SQLite cannot alter a CHECK, so the
migration (next free number, `0084_*`) rebuilds `users` following the existing
`.sql` + `.verify.sql` + `.meta.toml` convention, rehearsed on a preview D1
first. Every reader of the enum (`planMiddleware.validPlan`,
`billing-shared.validTier`, `PLAN_QUOTAS`, `src/config/plans.ts`,
`/api/plans/catalog`, admin panels) is updated in the same story.

### 3. Usage ledger (outbox) in D1

New table `usage_events` — the source of truth for what we bill:

| Column | Notes |
|---|---|
| `id` | ULID; also sent to Stripe as the meter-event `identifier` |
| `account_user_id` | billing account = **session owner** (`sessions.owner_id`) |
| `session_id` | |
| `metric` | `active_participants` now; `ai_insight_runs`, `caption_minutes` later |
| `quantity` | integer ≥ 0 |
| `billable` | 0 when the stored tier is not `payg`, when the tier was promo-upgraded (ADR-0074), or quantity = 0 |
| `occurred_at` | session close time |
| `reported_at`, `attempts`, `last_error` | outbox state |
| `UNIQUE(session_id, metric)` | guarantees one record per session even when close is replayed or both close paths race |

Written with `INSERT OR IGNORE` in the same D1 batch as
`closeSessionWithVotes` — from **both** `lifecycle-close.ts` and
`stale-session-sweep.ts`. Repository function per ADR-0069 (no inline D1 in
routes).

**Billing reads the stored tier, not the effective tier.** Per CLAUDE.md rule
11 / ADR-0074, background code must be explicit about which tier it reads; here
the correct read is the *stored* `users.plan` (what the customer bought), so a
promo window can never generate charges.

### 4. Stripe Billing Meters (postpaid)

- One-time Stripe setup (test mode first): a **Meter** (`event_name`
  `qesto_active_participants`, aggregation `sum`, customer mapping by
  `stripe_customer_id`), a Product "Qesto usage" and a **metered Price**
  (`recurring[usage_type]=metered`, `recurring[meter]=<meter id>`, monthly,
  EUR). Volume discounts and an included free allowance are expressed as a
  **graduated tiered price** (first tier €0), so no allowance logic lives in Qesto.
- Non-secret ids go in `wrangler.toml [vars]`
  (`STRIPE_PAYG_METERED_PRICE_ID`, `STRIPE_PARTICIPANT_METER_EVENT_NAME`);
  `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` stay secrets (hard rule 2).
- **Only the Billing Meters API.** The legacy usage-records API is removed in
  current Stripe API versions and must not be used.
- `stripe-client.ts` gains `billing.meterEvents.create`,
  `invoices.createPreview` (estimated bill in Settings) and
  `billing.meters.eventSummaries` (reconciliation).

### 5. Reporter on the hourly cron

`worker/scheduled-jobs.ts` (hourly tick) sends unreported `billable=1` rows in
bounded batches: `POST /v1/billing/meter_events` with `event_name`,
`payload[stripe_customer_id]`, `payload[value]=quantity`,
`identifier=<usage_events.id>`, `timestamp=occurred_at`. Success sets
`reported_at`; failure increments `attempts` with backoff, through the existing
Stripe circuit breaker. Constraints the reporter must respect:

- Stripe only accepts meter events with a timestamp within the **past 35 days**
  → alert (AE + ops paging) when any row is older than 7 days and still
  unreported.
- Stripe de-duplicates `identifier` only over a rolling window; `reported_at`
  in our ledger is the primary double-billing guard.
- Daily reconciliation: sum of reported ledger rows per customer vs Stripe
  meter event summaries; drift raises an alert.

### 6. Checkout, portal and webhooks

- `POST /api/billing/checkout` with `plan: 'payg'` creates a Checkout Session in
  `mode: 'subscription'` with the metered price and **no quantity**; keeps
  `billing_address_collection` + `tax_id_collection`; enables Stripe Tax
  (`automatic_tax[enabled]=true`) for EU VAT. Annual/monthly interval and
  `seat_count` disappear for `payg`. Still behind `requireVerifiedEmail` (DD-10).
- `tierFromPriceId()` maps the metered price id to `payg`.
- Webhooks: keep subscription created/updated/deleted handling; add
  `invoice.paid` (audit + clear dunning state) and make
  `invoice.payment_failed` meaningful: after Stripe's final retry
  (`customer.subscription.updated` → `unpaid`/`canceled`) the account drops to
  `free`; while `past_due`, starting **new** sessions is blocked but running
  sessions are never cut off.
- Billing portal stays (card updates, invoice history).

### 7. Customer cost control

- **Monthly spending cap** set by the host (stored per account), with emails
  (Resend) at 80 % and 100 % of the cap based on ledger totals × price.
- At 100 %: no new sessions start; live sessions continue. Optionally mirror
  with Stripe billing alerts on the meter.
- Host-configurable **max participants per session** (≤ safety cap) enforced at
  DO admission, next to the existing per-IP and capacity caps.
- Settings shows "usage this month" (ledger) and "estimated invoice"
  (`invoices.createPreview`).

### 8. Pricing (PO input required — not decided here)

Price per active participant, size of the free allowance, and volume tiers are a
PO decision for `BILL-USAGE-ADR-01`. Inputs: realtime + AI cost per participant
(validate `tenant-cost.ts` estimates against the Cloudflare bill), competitor
per-event pricing (market-research), and a break-even check that a typical
Signal host today (€29/month) is not made worse off. Stripe's minimum charge
amount means tiny monthly totals will roll forward or be waived — document the
behaviour in Terms.

## Architecture

```
Participant interacts ──WS──► SessionRoom DO  (Set<voterId> of active participants)
Host closes / hourly stale sweep
   └─► DO /close  ──► { counts, votes, activeParticipants }
         └─► D1 batch: closeSessionWithVotes + INSERT OR IGNORE usage_events
Hourly cron (worker/scheduled-jobs.ts)
   └─► reporter: usage_events (billable, unreported) ──► Stripe /v1/billing/meter_events
Stripe: meter → metered price (graduated) → monthly invoice in arrears → card charge
   └─► webhooks: invoice.paid / payment_failed / subscription.updated|deleted
         └─► users.plan (payg ↔ free), audit_events, plan-cache invalidation
Daily: reconciliation (ledger vs meter event summaries) ──► AE + alert
```

## Alternatives considered

| Option | Why not (now) |
|---|---|
| **Prepaid credits** (buy packs via one-time Checkout, deduct balance) | No credit risk, but requires our own balance ledger, top-ups, refunds of unused credit and expiry rules. Revisit for enterprise/education if bad-debt becomes material. |
| **Hybrid base fee + overage** | Predictable revenue but is not the "pay for what you use" model PO asked for. Can be added later as an extra recurring price on the same subscription. |
| **Per hosted session** (flat fee per session) | Simple, but a 5-person retro and a 2 000-person town hall cost the same; does not track our cost or delivered value. |
| **Per concurrent socket / peak connections** | Inflatable by bots and reconnects; bills hosts for non-participation. |
| **Keep `starter` key, change only pricing** | Avoids the CHECK rebuild but keeps a misleading tier name across code, analytics and admin; one-off migration cost judged lower than permanent confusion. |
| **Legacy Stripe usage records** | Removed in current API versions. |

## Risks

| Risk | Mitigation |
|---|---|
| Bot / leaked-code inflation of a host's bill | Bill only *active* participants; host max-participants; existing per-IP rate limits; spending cap |
| Double billing (close replay, sweep + manual close race) | `UNIQUE(session_id, metric)`; Stripe `identifier`; `reported_at` outbox state |
| Lost usage (reporter down > 35 days) | Ageing alert at 7 days; reconciliation job |
| Bad debt (postpaid) | Card required up front; Stripe Smart Retries; `past_due` blocks new sessions; spending cap |
| D1 `users` table rebuild | Preview rehearsal, `.verify.sql`, backup per DR runbook, deploy in a quiet window |
| Promo window generating charges | Ledger reads stored tier; `billable=0` when `plan_stored` differs |
| Privacy | Ledger holds counts only; no voter ids or IP hashes leave the DO |
| Customer trust ("surprise bill") | Live usage + estimated invoice in Settings; 80/100 % emails; clear Terms |
| Tax / invoicing | Stripe Tax + tax-id collection; invoice in arrears stated in Terms |

## Rollout

1. `BILL-USAGE-ADR-01`: PO sets prices; ADR → Accepted.
2. Build Train A (metering, tier, Stripe reporter, checkout/webhooks, security
   review, tests) with `USAGE_BILLING_ENABLED="false"` and Stripe in **test
   mode**; end-to-end with Stripe **test clocks** to simulate a billing month.
3. Verify in the Stripe dashboard whether any live subscriptions exist; if so,
   email them ≥ 30 days ahead and migrate at period end (subscription update to
   the metered price, `proration_behavior=none`).
4. Ship Train B (spending caps, pricing page + Settings usage UI in 5 languages,
   Terms/Legal/help copy, Stripe Tax).
5. Flip `STRIPE_PAYMENTS_ENABLED="true"` and `USAGE_BILLING_ENABLED="true"`
   together; watch AE (meter-event failures, reconciliation drift, checkout
   conversion).
6. **Rollback**: `USAGE_BILLING_ENABLED="false"` stops new checkouts and the
   reporter; the ledger keeps recording, so nothing is lost and reporting can
   resume within the 35-day window.

## Open questions (PO)

1. Price per active participant, free allowance per month, volume tiers.
2. Does an energizer-only interaction count as "active"? (Proposal: yes.)
3. Team billing: bill the session owner (this ADR) or a team-level billing
   account? Proposed as a follow-up ADR once team usage is visible.
4. Do Chorus contracts get a metered component (overage above contract)?
5. Separate meters for AI insight runs and caption minutes — price or include?
