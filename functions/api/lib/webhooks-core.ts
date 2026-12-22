/** Webhook types, KV keys, and HMAC helpers (#687). */

// WEBHOOK-01 — Generic outbound webhook delivery.
//
// Stores webhook configs in INTEGRATIONS_KV under:
//   webhook:config:{teamId}:{webhookId}     — WebhookConfig blob
//   webhook:team-index:{teamId}             — string[] webhookIds (reverse index for fast list)
//   webhook:delivery:{webhookId}            — DeliveryEntry[] (last 50, 7-day TTL)
//
// Wire format on outbound POST:
//   Headers:
//     Content-Type:       application/json
//     X-Qesto-Event:      session.closed
//     X-Qesto-Timestamp:  <epoch_ms>
//     X-Qesto-Signature-256: sha256=<hex_hmac>
//   Body: { event, timestamp, data }
//
// Retry policy: up to 3 attempts; sleeps 1000/2000/4000 ms between attempts.
// Each attempt has a 10s timeout. Delivery is best-effort; failures are logged
// to the per-webhook delivery log and do not propagate to the caller.

import { z } from 'zod'

export const WebhookTeamIndexSchema = z.array(z.string())

// ─── Types ───────────────────────────────────────────────────────────────────

export type WebhookEvent =
  | 'session.closed'
  | 'session.started'
  | 'session.energizer'
  | 'energizer.activated'
  | 'sentiment.threshold'
  | 'leaderboard.milestone'

export const KNOWN_WEBHOOK_EVENTS: readonly WebhookEvent[] = [
  'session.closed',
  'session.started',
  'session.energizer',
  'energizer.activated',
  'sentiment.threshold',
  'leaderboard.milestone',
] as const

/** Target: 95% of deliveries complete within 5 minutes (INT-WEBHOOK-MATURITY-01). */
export const WEBHOOK_DELIVERY_SLA_MS = 5 * 60 * 1000

export interface WebhookConfig {
  id: string
  teamId: string
  url: string
  /** HMAC secret — generated server-side on create, never returned after creation. */
  secret: string
  events: WebhookEvent[]
  enabled: boolean
  createdAt: number
  updatedAt: number
  createdBy: string
}

export interface DeliveryEntry {
  id: string
  webhookId: string
  event: string
  url: string
  statusCode: number | null
  success: boolean
  attempt: number
  durationMs: number
  deliveredAt: number
  error?: string
}

export interface WebhookPayload {
  event: WebhookEvent
  timestamp: number
  data: Record<string, unknown>
}

// ─── KV key builders ─────────────────────────────────────────────────────────

export function webhookConfigKey(teamId: string, webhookId: string): string {
  return `webhook:config:${teamId}:${webhookId}`
}

export function webhookTeamIndexKey(teamId: string): string {
  return `webhook:team-index:${teamId}`
}

export function webhookDeliveryKey(webhookId: string): string {
  return `webhook:delivery:${webhookId}`
}

// ─── Constants ───────────────────────────────────────────────────────────────


// ─── HMAC signing ────────────────────────────────────────────────────────────

/**
 * Compute hex HMAC-SHA256 of `body` using `secret`. Returns lower-case hex.
 */
export async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  const bytes = new Uint8Array(mac)
  let out = ''
  for (const b of bytes) out += b.toString(16).padStart(2, '0')
  return out
}

/**
 * Generate a 32-byte random hex secret for HMAC signing (64 chars).
 */
export function generateWebhookSecret(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  let out = ''
  for (const b of bytes) out += b.toString(16).padStart(2, '0')
  return out
}

