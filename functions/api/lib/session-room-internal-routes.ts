/**
 * Internal SessionRoom REST handlers for purge, captions, copilot checkpoints,
 * and energizer sync. Extracted from SessionRoom.ts (#687).
 */
import { CLOSE_NORMAL } from '../realtime'
import { CaptionBroadcastPayloadSchema, type CaptionsHandler } from './session-room-captions-handler'
import { decodeRequestBody } from './boundary-decode'
import type { EnergizerHandler } from './session-room-energizer-handler'
import type { SessionRoomState } from './session-room-context'
import {
  CopilotCheckpointPayloadSchema,
  EnergizerSyncPayloadSchema,
} from './session-room-ingress-schemas'

type InternalRoom = {
  ctx: DurableObjectState
  state: SessionRoomState
  captionsHandler: CaptionsHandler
  energizerHandler: EnergizerHandler
}

export async function handlePurge(room: InternalRoom): Promise<Response> {
  // Session deleted / GDPR erasure: drop every socket and ALL room state
  // (voter maps, open-text answers, energizer data). Previously DO storage
  // outlived the session indefinitely.
  for (const ws of room.ctx.getWebSockets()) {
    try { ws.close(CLOSE_NORMAL, 'session deleted') } catch { /* ignore */ }
  }
  await room.ctx.storage.deleteAlarm()
  await room.ctx.storage.deleteAll()
  room.state.voteBuffer = []
  room.state._counts = null
  room.state._voters = null
  return new Response(JSON.stringify({ ok: true, data: { purged: true } }), { headers: { 'content-type': 'application/json' } })
}

export async function handleCaptionsActiveLocales(room: InternalRoom): Promise<Response> {
  const state = await room.captionsHandler.getState()
  return new Response(
    JSON.stringify({
      active: state?.active === true,
      sourceLocale: state?.sourceLocale ?? null,
      locales: room.captionsHandler.activeLocales(),
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )
}

export async function handleCaptionsBroadcast(room: InternalRoom, req: Request): Promise<Response> {
  const decoded = await decodeRequestBody(req, CaptionBroadcastPayloadSchema)
  if (!decoded.ok) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: { code: 'invalid_payload', message: 'Malformed caption broadcast payload' },
      }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    )
  }
  room.captionsHandler.broadcast(decoded.data)
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

export async function handleCopilotCheckpoint(room: InternalRoom, req: Request): Promise<Response> {
  const decoded = await decodeRequestBody(req, CopilotCheckpointPayloadSchema)
  if (!decoded.ok) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: { code: 'invalid_payload', message: 'Malformed checkpoint payload' },
      }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    )
  }
  const payload = decoded.data
  const frame = JSON.stringify({
    type: 'copilot_checkpoint',
    data: { stepId: payload.stepId, tool: payload.tool, summary: payload.summary },
    timestamp: Date.now(),
  })
  let delivered = 0
  for (const ws of room.ctx.getWebSockets()) {
    try {
      ws.send(frame)
      delivered++
    } catch {
      /* socket closed mid-broadcast — ignore */
    }
  }
  return new Response(JSON.stringify({ ok: true, delivered }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

export async function handleEnergizerSync(room: InternalRoom, req: Request): Promise<Response> {
  const decoded = await decodeRequestBody(req, EnergizerSyncPayloadSchema)
  if (!decoded.ok) {
    return new Response(
      JSON.stringify({ ok: false, error: { code: 'invalid_payload', message: 'Malformed energizer sync payload' } }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    )
  }
  const payload = decoded.data
  const applied =
    payload.action === 'activate'
      ? await room.energizerHandler.syncActivate(payload.energizer as unknown as Parameters<EnergizerHandler['syncActivate']>[0])
      : payload.action === 'advance'
        ? await room.energizerHandler.syncAdvance(payload.energizerId, payload.currentIndex, payload.completed)
        : await room.energizerHandler.syncComplete(payload.energizerId)
  return new Response(JSON.stringify({ ok: true, applied }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

export async function handleEnergizerState(room: InternalRoom): Promise<Response> {
  const energizer = await room.energizerHandler.getActiveEnergizer()
  return new Response(JSON.stringify({ ok: true, energizer }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}
