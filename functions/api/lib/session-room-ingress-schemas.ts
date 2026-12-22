/**
 * SessionRoom ingress size cap and internal REST payload schemas.
 * Extracted from SessionRoom.ts (#687).
 */
import { z } from 'zod'

// #581: hard cap on inbound WS frame size. The largest legitimate client frame
// (energizer_activate carrying a full leaderboard) is well under this. Frames
// larger than this are rejected before JSON.parse to avoid CPU/memory
// amplification from a hostile socket. 64 KiB.
export const MAX_WS_FRAME_BYTES = 64 * 1024

// COPILOT-CHECKPOINT-01 (ADR-0056): shape of the internal `/copilot/checkpoint`
// payload the API worker posts. Validated at the DO ingress boundary (HLT-031,
// issue #686) instead of a bare `JSON.parse(...) as {...}` cast.
export const CopilotCheckpointPayloadSchema = z.object({
  stepId: z.string(),
  tool: z.string(),
  summary: z.string(),
})

// Audit E-2: internal `/energizer-sync` payload posted by the REST plane when
// the host activates/advances/completes an energizer, so the DO — the single
// participant-facing plane — reflects it. The `energizer` payload is validated
// further by isValidLiveEnergizer inside the handler.
export const EnergizerSyncPayloadSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('activate'), energizer: z.record(z.string(), z.unknown()) }),
  z.object({
    action: z.literal('advance'),
    energizerId: z.string(),
    currentIndex: z.number().int().nonnegative(),
    completed: z.boolean(),
  }),
  z.object({ action: z.literal('complete'), energizerId: z.string() }),
])
