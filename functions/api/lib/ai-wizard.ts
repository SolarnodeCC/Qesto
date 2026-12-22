import type { Env } from '../types'
import { z } from 'zod'
import {
  PARALLEL_BATCH_FOCI,
  FAST_MODEL,
  QUALITY_FALLBACK_MODEL,
  TARGET_QUESTION_COUNT,
  invokeWithSecondaryModel,
  scoreConfidence,
  buildSystemPrompt,
  buildUserPrompt,
  extractJson,
  WizardValidationError,
  WizardAIError,
  type GenerateInput,
  type GenerateResult,
  type GeneratedQuestion,
} from './ai-wizard-shared'
import {
  invokeAIStream,
  parseAIQuestions,
  mergeQuestionBatches,
  buildMessages,
  extractCompleteQuestionObjects,
  validateSingleQuestion,
} from './ai-wizard-stream'

export type { GenerateInput, GeneratedQuestion, GenerateResult } from './ai-wizard-shared'
export { WizardValidationError, WizardAIError, FAST_MODEL, QUALITY_FALLBACK_MODEL } from './ai-wizard-shared'

export async function generateQuestions(
  ai: Env['AI'],
  input: GenerateInput,
  model = FAST_MODEL,
): Promise<GenerateResult> {
  if (model !== FAST_MODEL) {
    const { messages, approxInputChars } = buildMessages(input)
    const raw = await invokeWithSecondaryModel(ai, model, messages, approxInputChars)
    return parseAIQuestions(raw)
  }

  const settled = await Promise.allSettled(
    PARALLEL_BATCH_FOCI.map(async (batchFocus) => {
      const { messages, approxInputChars } = buildMessages(input, batchFocus)
      const raw = await invokeWithSecondaryModel(ai, model, messages, approxInputChars)
      return parseAIQuestions(raw)
    })
  )

  const fulfilled = settled
    .filter((result): result is PromiseFulfilledResult<GenerateResult> => result.status === 'fulfilled')
    .map((result) => result.value)
  if (fulfilled.length > 0) return mergeQuestionBatches(fulfilled)

  const firstError = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected')?.reason
  throw firstError instanceof Error ? firstError : new WizardAIError('AI generation failed')
}

function dedupKey(prompt: string): string {
  return prompt.trim().toLowerCase().replace(/\s+/g, ' ')
}

// Streaming counterpart of generateQuestions: runs the same parallel batches but
// with token streaming, invoking `onQuestion` the moment each question finishes
// generating. A shared dedup set spans both batches and the TARGET_QUESTION_COUNT
// cap is enforced across them. Returns the merged result (same shape as
// generateQuestions) once both streams complete. If streaming yields nothing
// parseable, falls back to a full-buffer parse so we never regress.
export async function streamQuestions(
  ai: Env['AI'],
  input: GenerateInput,
  onQuestion: (q: GeneratedQuestion) => void | Promise<void>,
  model = FAST_MODEL,
): Promise<GenerateResult> {
  const foci = model === FAST_MODEL ? PARALLEL_BATCH_FOCI : [undefined]
  const seen = new Set<string>()
  const emitted: GeneratedQuestion[] = []
  const rawByBatch: string[] = []
  let capReached = false

  const emit = async (q: GeneratedQuestion): Promise<void> => {
    if (capReached) return
    const key = dedupKey(q.prompt)
    if (!key || seen.has(key)) return
    seen.add(key)
    emitted.push(q)
    await onQuestion(q)
    if (emitted.length >= TARGET_QUESTION_COUNT) capReached = true
  }

  const settled = await Promise.allSettled(
    foci.map(async (batchFocus) => {
      const { messages, approxInputChars } = buildMessages(input, batchFocus)
      let scanCursor = 0
      const raw = await invokeAIStream(ai, model, messages, approxInputChars, async (rawSoFar) => {
        if (capReached) return
        const { objects, cursor } = extractCompleteQuestionObjects(rawSoFar, scanCursor)
        scanCursor = cursor
        for (const objText of objects) {
          if (capReached) break
          let parsed: unknown
          try {
            parsed = JSON.parse(objText)
          } catch {
            continue // not yet valid JSON despite balanced braces — skip
          }
          const question = validateSingleQuestion(parsed)
          if (question) await emit(question)
        }
      })
      rawByBatch.push(raw)
      return raw
    }),
  )

  const anyFulfilled = settled.some((r) => r.status === 'fulfilled')
  if (!anyFulfilled) {
    const firstError = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')?.reason
    throw firstError instanceof Error ? firstError : new WizardAIError('AI generation failed')
  }

  // If incremental parsing surfaced nothing (e.g. the model emitted the array in
  // one final burst that our per-delta scan missed, or non-stream fallback), run
  // the authoritative full-buffer parse over each batch and emit from there.
  if (emitted.length === 0) {
    for (const raw of rawByBatch) {
      try {
        const parsed = parseAIQuestions(raw)
        for (const q of parsed.questions) await emit(q)
      } catch {
        // skip unparseable batch; another batch may still yield questions
      }
    }
  }

  if (emitted.length === 0) {
    throw new WizardValidationError('AI response did not contain any valid questions')
  }

  const confidence = scoreConfidence(
    rawByBatch.join(''),
    rawByBatch.join(''),
    emitted.length,
  )
  return { questions: emitted, confidence }
}

// Exported for unit tests.
export const __internal = {
  buildSystemPrompt,
  buildUserPrompt,
  extractJson,
  extractCompleteQuestionObjects,
  validateSingleQuestion,
  scoreConfidence,
  FAST_MODEL,
  QUALITY_FALLBACK_MODEL,
  TARGET_QUESTION_COUNT,
}
// Re-export for handler to catch validation errors cleanly.
export { z }
