import { withTimeout } from './shared/async'
import { z } from 'zod'
import type { Env } from '../types'
import { AIQuestionsOutputSchema } from './domain-schemas'
import { logEvent } from './log'
import { MAX_TOKENS, WIZARD_CALL_TIMEOUT_MS, WIZARD_STREAM_IDLE_TIMEOUT_MS, TARGET_QUESTION_COUNT, scoreConfidence, repairAIOutput, extractJson, normalise, buildSystemPrompt, buildUserPrompt, WizardAIError, WizardValidationError, type GenerateInput, type GenerateResult, type GeneratedQuestion } from './ai-wizard-shared'

// ── Streaming generation (WIZ-AI-01 token streaming) ───────────────────────────
// Workers AI returns a ReadableStream of SSE bytes when called with
// stream: true. Each frame is `data: {"response":"<delta>"}` and the stream
// terminates with `data: [DONE]`. We accumulate the deltas into a growing raw
// string and call onDelta after each chunk so the caller can incrementally
// parse complete question objects out of the partial JSON.
export async function invokeAIStream(
  ai: Env['AI'],
  model: string,
  messages: Array<{ role: string; content: string }>,
  approxInputChars: number,
  onDelta: (rawSoFar: string) => void | Promise<void>,
): Promise<string> {
  const t0 = Date.now()
  let res: ReadableStream<Uint8Array> | { response?: string } | string
  try {
    res = (await withTimeout(
      ai.run(model, {
        messages,
        max_tokens: MAX_TOKENS,
        stream: true,
      }) as unknown as Promise<ReadableStream<Uint8Array> | { response?: string } | string>,
      WIZARD_CALL_TIMEOUT_MS,
      'ai.wizard.stream_open',
    ))
  } catch (err) {
    // Surface as a Wizard* error so the route's non-streaming fallback engages
    // instead of rethrowing a raw platform error to the SSE client.
    logEvent({ event: 'ai.wizard.stream_open_error', model, latencyMs: Date.now() - t0, error: err instanceof Error ? err.message : String(err) })
    throw new WizardAIError('AI stream could not be opened')
  }

  // Defensive fallback: some environments/mocks ignore stream:true and return a
  // plain envelope. Treat it as a single, already-complete delta.
  if (!(res instanceof ReadableStream)) {
    const raw =
      typeof res === 'string' ? res : typeof res?.response === 'string' ? res.response : ''
    if (raw) await onDelta(raw)
    logEvent({
      event: 'ai.wizard.stream_nonstream',
      model,
      latencyMs: Date.now() - t0,
      approxInputChars,
      outputChars: raw.length,
    })
    return raw
  }

  const reader = res.getReader()
  const decoder = new TextDecoder()
  let sseBuffer = ''
  let raw = ''
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>
    try {
      // A stalled stream used to hang the SSE response (and the user's spinner).
      chunk = await withTimeout(reader.read(), WIZARD_STREAM_IDLE_TIMEOUT_MS, 'ai.wizard.stream_read')
    } catch (err) {
      void reader.cancel().catch(() => undefined)
      logEvent({ event: 'ai.wizard.stream_stalled', model, latencyMs: Date.now() - t0, outputChars: raw.length, error: err instanceof Error ? err.message : String(err) })
      throw new WizardAIError('AI stream stalled')
    }
    const { value, done } = chunk
    if (done) break
    sseBuffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
    let boundary = sseBuffer.indexOf('\n\n')
    while (boundary !== -1) {
      const frame = sseBuffer.slice(0, boundary)
      sseBuffer = sseBuffer.slice(boundary + 2)
      boundary = sseBuffer.indexOf('\n\n')
      const dataLines = frame
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice('data:'.length).trim())
      if (dataLines.length === 0) continue
      const payload = dataLines.join('\n')
      if (payload === '[DONE]') continue
      try {
        // Validate the SSE frame at the boundary (HLT-031, #686) instead of a
        // bare `JSON.parse(...) as {...}` cast.
        const parsed = z.object({ response: z.string() }).safeParse(JSON.parse(payload))
        if (parsed.success && parsed.data.response.length > 0) {
          raw += parsed.data.response
          await onDelta(raw)
        }
      } catch {
        // Ignore malformed frames; the model occasionally emits keep-alive noise.
      }
    }
  }

  logEvent({
    event: 'ai.wizard.stream_ok',
    model,
    latencyMs: Date.now() - t0,
    approxInputChars,
    outputChars: raw.length,
  })
  return raw
}

// Validate and normalise a single question object pulled mid-stream. Reuses the
// full repair/Zod/normalise pipeline by wrapping the object as a one-item batch,
// so a streamed question is held to exactly the same bar as a buffered one.
// Returns null when the object is incomplete or fails validation.
export function validateSingleQuestion(obj: unknown): GeneratedQuestion | null {
  const result = AIQuestionsOutputSchema.safeParse(repairAIOutput({ questions: [obj] }))
  if (!result.success || result.data.questions.length === 0) return null
  const normalised = normalise(result.data)
  return normalised[0] ?? null
}

// Scan accumulated raw AI text for question objects that have fully closed since
// `cursor`. Locates the `questions` array, then walks characters tracking string
// state and brace depth so that braces inside string literals don't corrupt the
// count. Returns each balanced top-level object string plus the advanced cursor.
// Pure and synchronous — exported via __internal for unit tests.
export function extractCompleteQuestionObjects(
  raw: string,
  cursor: number,
): { objects: string[]; cursor: number } {
  // Find the start of the questions array only once we are past it.
  let scanStart = cursor
  if (cursor === 0) {
    const keyIdx = raw.search(/"questions"\s*:\s*\[/)
    if (keyIdx === -1) return { objects: [], cursor: 0 }
    scanStart = raw.indexOf('[', keyIdx) + 1
  }

  const objects: string[] = []
  let i = scanStart
  let nextCursor = scanStart
  while (i < raw.length) {
    // Skip until the next object opens.
    if (raw[i] !== '{') {
      i++
      continue
    }
    const objStart = i
    let depth = 0
    let inString = false
    let escaped = false
    let closed = false
    for (; i < raw.length; i++) {
      const ch = raw[i]
      if (escaped) {
        escaped = false
        continue
      }
      if (ch === '\\') {
        if (inString) escaped = true
        continue
      }
      if (ch === '"') {
        inString = !inString
        continue
      }
      if (inString) continue
      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) {
          objects.push(raw.slice(objStart, i + 1))
          i++
          nextCursor = i
          closed = true
          break
        }
      }
    }
    if (!closed) break // object still streaming — stop and resume later
  }
  return { objects, cursor: nextCursor }
}

export function parseAIQuestions(raw: string): GenerateResult {
  let cleaned: string
  try {
    cleaned = extractJson(raw)
  } catch (err) {
    throw err instanceof WizardValidationError
      ? err
      : new WizardValidationError('Failed to extract JSON from AI response')
  }

  let parsedObj: unknown
  try {
    parsedObj = JSON.parse(cleaned)
  } catch (err) {
    throw new WizardValidationError(
      `AI response was not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    )
  }

  const result = AIQuestionsOutputSchema.safeParse(repairAIOutput(parsedObj))
  if (!result.success) {
    throw new WizardValidationError(
      'AI response did not match question schema',
      result.error.flatten(),
    )
  }

  const questions = normalise(result.data)
  const confidence = scoreConfidence(raw, cleaned, questions.length)
  return { questions, confidence }
}

export function mergeQuestionBatches(batches: GenerateResult[]): GenerateResult {
  const seen = new Set<string>()
  const questions: GeneratedQuestion[] = []

  for (const batch of batches) {
    for (const question of batch.questions) {
      const key = question.prompt.trim().toLowerCase().replace(/\s+/g, ' ')
      if (!key || seen.has(key)) continue
      seen.add(key)
      questions.push(question)
      if (questions.length >= TARGET_QUESTION_COUNT) break
    }
    if (questions.length >= TARGET_QUESTION_COUNT) break
  }

  const confidence = batches.length === 0
    ? 0
    : Number((batches.reduce((sum, batch) => sum + batch.confidence, 0) / batches.length).toFixed(2))
  return { questions, confidence }
}

export function buildMessages(
  input: GenerateInput,
  batchFocus?: string,
): { messages: Array<{ role: 'system' | 'user'; content: string }>; approxInputChars: number } {
  const systemPrompt = buildSystemPrompt(input.language)
  const userPrompt = buildUserPrompt(input, batchFocus)
  return {
    approxInputChars: systemPrompt.length + userPrompt.length,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  }
}

