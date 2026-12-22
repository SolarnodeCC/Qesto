// Billing API routes (BILL-04): plan management, quota tracking.
//
// Routes (all mounted under `/api`):
//   GET  /api/plans/catalog          public `PLAN_QUOTAS` snapshot (WS6 / F-04)
//   GET  /api/plans/:userId/usage    quota usage for authenticated user
//   POST /api/billing/portal         Stripe billing portal session
//   GET  /api/billing/invoices       Stripe invoice history
//   POST /api/billing/subscription   Stripe subscription management
//   POST /api/billing/webhook/stripe   handled in ./billing-webhooks (#687)

// Billing API routes (BILL-04): plan management, quota tracking.
//
// Routes (all mounted under `/api`):
//   GET  /api/plans/catalog          public `PLAN_QUOTAS` snapshot (WS6 / F-04)
//   GET  /api/plans/:userId/usage    quota usage for authenticated user
//   POST /api/billing/portal         Stripe billing portal session
//   GET  /api/billing/invoices       Stripe invoice history
//   POST /api/billing/subscription   Stripe subscription management

import { Hono } from 'hono'
import { errorResponse } from '../lib/error-handler'
import { getQuotaUsage } from '../lib/quota'
import { readKvText } from '../lib/kv'
import { authMiddleware, type AuthVariables } from '../middleware/auth'
import { planMiddleware, type PlanVariables } from '../middleware/plan'
import { validateBody } from '../lib/request-validation'
import { BillingSubscriptionSchema } from '../lib/domain-schemas'
import { validateKvJson, StripeCustomerRecordSchema, StripeSubscriptionRecordSchema } from '../lib/protocol-schemas'
import { PLAN_QUOTAS, type Env, type PlanTier } from '../types'
import { makeStripeClient } from '../lib/stripe-client'
import { freeAccessStatus } from '../lib/free-access'
import { promoInsightsCap } from '../lib/promo-ai-quota'
import {
  countInsightsThisMonth,
} from '../repositories/billingRepository'
import { stripePaymentsEnabled, STRIPE_DISABLED_CODE } from '../lib/integrations-policy'
import { logBestEffort, logEvent } from '../lib/log'

type Vars = AuthVariables & PlanVariables
import * as shared from './billing-shared'
import { requireVerifiedEmail } from '../lib/email-verification'

export function mountBillingRoutes(parent: Hono<{ Bindings: Env; Variables: Vars }>) {
  const app = new Hono<{ Bindings: Env; Variables: Vars }>()

  // GET /api/plans/catalog — Authoritative PLAN_QUOTAS for web + external clients (no auth).
  app.get('/plans/catalog', (c) => {
    const tiers: PlanTier[] = ['free', 'starter', 'team']
    const data = Object.fromEntries(tiers.map((t) => [t, shared.catalogRow(PLAN_QUOTAS[t])])) as Record<
      PlanTier,
      ReturnType<typeof shared.catalogRow>
    >
    // ADR-0074: the tiers stay honest — the promo is reported alongside them,
    // never folded into what a tier contains, because this payload is what the
    // public pricing page renders.
    return c.json({
      ok: true,
      data: {
        ...data,
        pricing: shared.catalogPricing(c.env),
        promo: freeAccessStatus(c.env),
        billingEnabled: stripePaymentsEnabled(c.env),
      },
      trace_id: c.get('trace_id'),
    })
  })

  // GET /api/plans/:userId/usage — Fetch quota usage for authenticated user
  app.get('/plans/:userId/usage', authMiddleware, planMiddleware, async (c) => {
    const user = c.get('user')
    const userId = c.req.param('userId')
    const plan = c.get('plan')
    const quotas = c.get('planQuotas')

    // Verify auth: can only check own quota
    if (user.sub !== userId) {
      return errorResponse(c, 403, 'forbidden', 'Can only check your own quota')
    }

    const usage = await getQuotaUsage(c.env.SESSIONS_KV, userId, quotas.maxSessionsPerMonth)

    // AI insights used this month — count from audit_events (best-effort; 0 if table missing)
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
    let insightsUsedThisMonth = 0
    try {
      insightsUsedThisMonth = await countInsightsThisMonth(c.env.DB, userId, monthStart)
    } catch (err) {
      // Best-effort: audit_events table may not exist in older deploys.
      logBestEffort(err, {
        traceId: c.get('trace_id') ?? 'billing',
        route: '/api/plans/:userId/usage',
        operation: 'd1.count_insights',
        errorClass: 'D1BestEffortError',
        reason: 'insights_count_non_blocking',
      })
    }

    // Calculate reset date (first day of next month)
    const resetDate = new Date(now.getFullYear(), now.getMonth() + 1, 1)

    return c.json({
      ok: true,
      data: {
        user_id: userId,
        plan,
        // ADR-0074: `plan` is the effective tier; when the promo upgraded this
        // request, `plan_stored` is what the account actually holds and what it
        // reverts to when the window closes.
        ...(c.get('plan_stored') ? { plan_stored: c.get('plan_stored') } : {}),
        free_access: freeAccessStatus(c.env),
        quotas: {
          max_sessions_per_month: quotas.maxSessionsPerMonth,
          max_participants_per_session: quotas.maxParticipantsPerSession,
          features_unlocked: quotas.featuresUnlocked,
        },
        usage: {
          sessions_created: usage.sessions_created,
          remaining: usage.remaining,
          insights_generated: insightsUsedThisMonth,
          insights_limit: promoInsightsCap(c.env),
        },
        reset_date: resetDate.toISOString(),
      },
      trace_id: c.get('trace_id'),
    })
  })

  // POST /api/billing/portal — create a Stripe billing portal session
  // Returns { url } for the frontend to redirect to.
  app.post('/billing/portal', authMiddleware, async (c) => {
    if (!stripePaymentsEnabled(c.env)) {
      logEvent({ event: 'stripe.disabled', route: '/api/billing/portal', trace_id: c.get('trace_id') })
      return errorResponse(c, 503, STRIPE_DISABLED_CODE, 'Stripe payments are disabled for this deployment')
    }
    const user = c.get('user')

    if (!c.env.STRIPE_SECRET_KEY) {
      return errorResponse(c, 503, 'misconfigured', 'Stripe not configured')
    }

    // Look up Stripe customer ID stored in USERS_KV
    const raw = await readKvText(c.env.USERS_KV, shared.stripeCustomerKey(user.sub))
    const record = validateKvJson(raw, StripeCustomerRecordSchema)

    if (!record?.customerId) {
      return errorResponse(c, 400, 'no_subscription', 'No Stripe subscription found for this account')
    }

    const stripe = makeStripeClient(c.env.STRIPE_SECRET_KEY)
    const session = await stripe.billingPortal.sessions.create({
      customer: record.customerId,
      return_url: c.env.PAGES_URL + '/settings',
    })

    return c.json({ ok: true, data: { url: session.url }, trace_id: c.get('trace_id') })
  })

  // GET /api/billing/invoices — list Stripe invoices for the authenticated user.
  app.get('/billing/invoices', authMiddleware, async (c) => {
    if (!stripePaymentsEnabled(c.env)) {
      // Soft-disable: return an empty, successful envelope so a stray client
      // probe never surfaces as a 503 / "unexpected error" (#1069). Mutation
      // routes below still refuse with stripe_disabled.
      logEvent({ event: 'stripe.disabled', route: '/api/billing/invoices', trace_id: c.get('trace_id') })
      return c.json({
        ok: true,
        data: { billingEnabled: false, invoices: [] },
        trace_id: c.get('trace_id'),
      })
    }
    const user = c.get('user')
    if (!c.env.STRIPE_SECRET_KEY) {
      return errorResponse(c, 503, 'misconfigured', 'Stripe not configured')
    }
    const raw = await readKvText(c.env.USERS_KV, shared.stripeCustomerKey(user.sub))
    const record = validateKvJson(raw, StripeCustomerRecordSchema)
    if (!record?.customerId) {
      return errorResponse(c, 400, 'no_subscription', 'No Stripe subscription found for this account')
    }
    const stripe = makeStripeClient(c.env.STRIPE_SECRET_KEY)
    const result = await stripe.invoices.list({ customer: record.customerId, limit: 20 })
    return c.json({
      ok: true,
      data: { billingEnabled: true, invoices: result.data },
      trace_id: c.get('trace_id'),
    })
  })

  // POST /api/billing/subscription — upgrade/downgrade/cancel active subscription.
  app.post('/billing/subscription', authMiddleware, async (c) => {
    if (!stripePaymentsEnabled(c.env)) {
      logEvent({ event: 'stripe.disabled', route: '/api/billing/subscription', trace_id: c.get('trace_id') })
      return errorResponse(c, 503, STRIPE_DISABLED_CODE, 'Stripe payments are disabled for this deployment')
    }
    const user = c.get('user')
    if (!c.env.STRIPE_SECRET_KEY) {
      return errorResponse(c, 503, 'misconfigured', 'Stripe not configured')
    }

    const validated = await validateBody(c, BillingSubscriptionSchema)
    if ('error' in validated) return validated.error
    const { data: body } = validated

    const subRaw = await readKvText(c.env.USERS_KV, shared.stripeSubscriptionKey(user.sub))
    const subRecord = validateKvJson(subRaw, StripeSubscriptionRecordSchema)
    if (!subRecord?.subscriptionId) {
      return errorResponse(c, 400, 'no_subscription', 'No Stripe subscription found for this account')
    }

    const stripe = makeStripeClient(c.env.STRIPE_SECRET_KEY)
    if (body.action === 'cancel') {
      const cancelled = await stripe.subscriptions.cancel(subRecord.subscriptionId)
      return c.json({ ok: true, data: { subscription: cancelled }, trace_id: c.get('trace_id') })
    }
    const updated = await stripe.subscriptions.updatePrice(subRecord.subscriptionId, body.subscriptionItemId!, body.priceId!)
    return c.json({ ok: true, data: { subscription: updated }, trace_id: c.get('trace_id') })
  })

  // POST /api/billing/checkout -- create a Stripe Checkout session.
  // ENTERPRISE-POLISH s8b: supports interval=monthly|annual for annual billing toggle.
  // Body: { plan: PlanTier, interval: 'monthly' | 'annual', seat_count?: number }
  // DD-10: no paid plan is bought on an unproven address.
  app.post('/billing/checkout', authMiddleware, requireVerifiedEmail, async (c) => {
    if (!stripePaymentsEnabled(c.env)) {
      logEvent({ event: 'stripe.disabled', route: '/api/billing/checkout', trace_id: c.get('trace_id') })
      return errorResponse(c, 503, STRIPE_DISABLED_CODE, 'Stripe payments are disabled for this deployment')
    }
    const user = c.get('user')
    const traceId = c.get('trace_id')
    if (!c.env.STRIPE_SECRET_KEY) {
      return errorResponse(c, 503, 'misconfigured', 'Stripe not configured')
    }
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
    const plan = (body?.plan as string) ?? 'starter'
    const interval = (body?.interval as string) === 'annual' ? 'annual' : 'monthly'
    const seatCount = typeof body?.seat_count === 'number' && body.seat_count > 0 ? body.seat_count : 1

    const pricing = shared.catalogPricing(c.env)
    const planRow = pricing[plan as keyof typeof pricing]
    if (!planRow) {
      return errorResponse(c, 400, 'bad_request', 'Unknown plan')
    }
    const priceId = interval === 'annual' ? planRow.annual_price_id : planRow.monthly_price_id
    if (!priceId) {
      return errorResponse(c, 400, 'bad_request', `No ${interval} price configured for plan ${plan}`)
    }

    const stripe = makeStripeClient(c.env.STRIPE_SECRET_KEY)
    const successUrl = `${c.env.PAGES_URL}/settings?checkout=success&plan=${plan}`
    const cancelUrl = `${c.env.PAGES_URL}/settings?checkout=cancelled`

    const params: Record<string, string> = {
      mode: 'subscription',
      'line_items[0][price]': priceId,
      'line_items[0][quantity]': String(seatCount),
      success_url: successUrl,
      cancel_url: cancelUrl,
      client_reference_id: user.sub,
      'metadata[userId]': user.sub,
      'metadata[plan]': plan,
      'metadata[interval]': interval,
      'metadata[seatCount]': String(seatCount),
      allow_promotion_codes: 'true',
      ...(user.email ? { customer_email: user.email } : {}),
    }
    // Collect billing address for VAT/invoice purposes
    params['billing_address_collection'] = 'required'
    // Show tax ID field for EU enterprise customers
    params['tax_id_collection[enabled]'] = 'true'

    const session = await stripe.checkoutSessions.create(params)
    return c.json({ ok: true, data: { url: session.url }, trace_id: traceId })
  })

  parent.route('/api', app)
}
