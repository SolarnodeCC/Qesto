/**
 * Helpers and types for the session→template Cloudflare Workflow.
 * Split from TemplateGenerationWorkflow.ts for Jankurai code_shape (#687).
 */

import { runAI, type AIGatewayEnv } from '../functions/api/lib/ai/ai-gateway'
import { AI_MODELS } from '../functions/api/lib/ai/models'

export interface SessionPipelinePayload {
  sessionId: string
  language: 'nl' | 'en' | 'de' | 'fr'
  questionCount: number
  participantCount: number
  durationMinutes: number
}

export interface SourceQuestion {
  id: string
  type: 'open' | 'scale' | 'multiple_choice'
  prompt: string
  options: Array<{ id: string; label: string }>
}

export interface GatedQuestion extends SourceQuestion {
  rewritten: string
  originalHash: string
}

export const AI_MODEL = AI_MODELS.LLAMA_70B
export const RETRY_ATTEMPTS = 3
export const RETRY_DELAY_MS = [150, 300, 600] // exponential backoff: 150ms, 300ms, 600ms
/** Classification confidence required to auto-publish; below this the template parks as draft. */
export const AUTO_PUBLISH_CONFIDENCE = 70

/** Map D1 question kinds onto the template pipeline's coarse type set. */
export function mapKindToTemplateType(kind: string): SourceQuestion['type'] {
  if (kind === 'likert' || kind === 'slider') return 'scale'
  if (kind === 'open' || kind === 'word_cloud' || kind === 'upvote') return 'open'
  return 'multiple_choice' // poll, multi_select, ranking, consent
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Call Workers AI with exponential backoff retry on transient failures
 */
export async function invokeAI(
  env: AIGatewayEnv,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  attempt = 0,
): Promise<string> {
  try {
    const response = (await runAI(env, AI_MODEL, { messages })) as { response?: string }
    return response.response ?? ''
  } catch (err) {
    if (attempt < RETRY_ATTEMPTS - 1) {
      const delay = RETRY_DELAY_MS[attempt]
      await new Promise((r) => setTimeout(r, delay))
      return invokeAI(env, messages, attempt + 1)
    }
    throw new Error(`AI call failed after ${RETRY_ATTEMPTS} attempts: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Log discard event (JSON lines format, 7-day TTL)
 */
export async function logDiscard(
  kv: KVNamespace,
  sessionId: string,
  reason: string,
  questionId?: string,
): Promise<void> {
  const logEntry = JSON.stringify({
    timestamp: new Date().toISOString(),
    sessionId,
    questionId,
    reason,
  })
  const logKey = `discard-log:${new Date().toISOString().split('T')[0]}`
  const existing = await kv.get(logKey)
  const newLog = existing ? `${existing}\n${logEntry}` : logEntry
  await kv.put(logKey, newLog, { expirationTtl: 604800 }) // 7 days
}

