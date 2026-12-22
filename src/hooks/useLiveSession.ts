import { useCallback, useEffect, useReducer, useRef } from 'react'
import { enqueueOfflineVote, flushOfflineVoteQueue } from '../lib/offline-vote-queue'
import { parseInitPayload, parseServerEnvelope } from '../lib/live-session-protocol'
import {
  buildLiveSessionWsUrl,
  buildLiveSessionSubprotocols,
  createReconnectingWs,
  sendWsJson,
} from './liveSessionWsTransport'
import {
  INITIAL,
  reducer,
  LIVE_PROTOCOL_VERSION,
  type Options,
  type LiveSessionSummary,
  type LiveQuestion,
  type LiveEnergizerState,
  type XrAvatarSync,
} from './useLiveSessionState'

export type {
  ReactionDelta,
  LiveEnergizerState,
  LivePollOption,
  LiveQuestion,
  LiveSessionSummary,
  LiveState,
  XrAvatarSync,
  Options,
} from './useLiveSessionState'
export { INITIAL, reducer } from './useLiveSessionState'

export function useLiveSession(sessionId: string | undefined, opts: Options = {}) {
  const [state, dispatch] = useReducer(reducer, INITIAL)
  const wsRef = useRef<WebSocket | null>(null)

  const {
    fingerprint,
    presenterToken,
    asPresenter = false,
    enabled = true,
    onCaptionSegment,
    onReactionDelta,
    onXrAvatarSync,
  } = opts
  // Stable ref so the message handler closure never captures a stale callback.
  const onCaptionSegmentRef = useRef(onCaptionSegment)
  onCaptionSegmentRef.current = onCaptionSegment
  const onReactionDeltaRef = useRef(onReactionDelta)
  onReactionDeltaRef.current = onReactionDelta
  const onXrAvatarSyncRef = useRef(onXrAvatarSync)
  onXrAvatarSyncRef.current = onXrAvatarSync
  const wantPresenter = asPresenter || !!presenterToken

  const handleMessage = useCallback(
    (ev: MessageEvent) => {
      try {
        const text = typeof ev.data === 'string' ? ev.data : String(ev.data)
        const rawUnknown: unknown = JSON.parse(text)
        const msg = parseServerEnvelope(rawUnknown)
        if (!msg) return
        switch (msg.type) {
          case 'init': {
            const init = parseInitPayload(msg.data)
            if (!init) return
            dispatch({
              kind: 'init',
              session: init.session as LiveSessionSummary,
              role: init.role,
              voterId: init.voterId,
              question: (init.question as LiveQuestion | null) ?? null,
              questionIndex: init.questionIndex,
              questionTotal: init.questionTotal,
              results: init.results,
              participants: init.participants,
              energizer: (init.energizer as LiveEnergizerState | null | undefined) ?? null,
              sentiment:
                (init.sentiment as { mood: 'positive' | 'neutral' | 'concerning'; sampleSize: number } | null | undefined) ??
                null,
              features: (init.features as string[] | undefined) ?? [],
              paused: init.paused,
            })
            break
          }
          case 'sentiment_signal': {
            const mood =
              msg.data.mood === 'positive' || msg.data.mood === 'neutral' || msg.data.mood === 'concerning'
                ? msg.data.mood
                : null
            if (!mood) return
            dispatch({
              kind: 'sentiment',
              mood,
              sampleSize: typeof msg.data.sampleSize === 'number' ? msg.data.sampleSize : 0,
            })
            break
          }
          case 'question':
            dispatch({
              kind: 'question',
              question: msg.data.question as LiveQuestion,
              index: (msg.data.index as number) ?? 0,
              total: (msg.data.total as number) ?? 0,
            })
            break
          case 'results':
            dispatch({
              kind: 'results',
              counts: msg.data.counts as Record<string, number>,
              total: msg.data.total as number,
            })
            break
          case 'participants':
            dispatch({ kind: 'participants', count: msg.data.count as number })
            break
          case 'session_closed':
            dispatch({
              kind: 'session_closed',
              counts: msg.data.counts as Record<string, number>,
              total: msg.data.total as number,
            })
            break
          case 'error':
            dispatch({
              kind: 'error',
              code: msg.data.code as string,
              message: msg.data.message as string,
            })
            break
          case 'session_paused':
            dispatch({ kind: 'session_paused' })
            break
          case 'session_resumed':
            dispatch({ kind: 'session_resumed' })
            break
          case 'all_done':
            dispatch({ kind: 'all_done' })
            break
          case 'energizer_state':
            dispatch({
              kind: 'energizer_state',
              energizer: (msg.data.energizer as LiveEnergizerState | null | undefined) ?? null,
            })
            break
          case 'caption_segment': {
            const d = msg.data
            if (
              typeof d.id === 'string' &&
              typeof d.ts === 'number' &&
              typeof d.lang === 'string' &&
              typeof d.text === 'string' &&
              typeof d.isFinal === 'boolean'
            ) {
              onCaptionSegmentRef.current?.({
                id: d.id,
                ts: d.ts,
                lang: d.lang,
                text: d.text,
                isFinal: d.isFinal,
              })
            }
            break
          }
          case 'reaction_delta': {
            const d = msg.data
            const counts = d.counts
            if (typeof counts === 'object' && counts !== null && typeof d.total === 'number') {
              onReactionDeltaRef.current?.({
                counts: counts as Record<string, number>,
                total: d.total,
              })
            }
            break
          }
          case 'xr_avatar_sync': {
            const d = msg.data
            if (Array.isArray(d.avatars) && typeof d.rev === 'number') {
              onXrAvatarSyncRef.current?.({
                avatars: d.avatars as XrAvatarSync['avatars'],
                rev: d.rev,
              })
            }
            break
          }
        }
      } catch {
        /* ignore unparseable frames */
      }
    },
    [],
  )

  useEffect(() => {
    if (!sessionId || !enabled) return
    const handle = createReconnectingWs({
      url: buildLiveSessionWsUrl(sessionId, fingerprint, { asPresenter: wantPresenter }),
      subprotocols: buildLiveSessionSubprotocols(presenterToken),
      onSocket: (ws) => {
        wsRef.current = ws
      },
      onOpen: (ws) => flushOfflineVoteQueue(sessionId, (payload) => sendWsJson(ws, payload)),
      onMessage: handleMessage,
      onStatus: (s) => {
        switch (s.kind) {
          case 'connecting':
            dispatch({ kind: 'connecting' })
            break
          case 'open':
            dispatch({ kind: 'open' })
            break
          case 'reconnecting':
            dispatch({
              kind: 'reconnecting',
              attempt: s.attempt,
              message: `Reconnecting in ${Math.round(s.delayMs / 1000)} seconds...`,
            })
            break
          case 'closed':
            dispatch({ kind: 'closed' })
            break
          case 'failed':
            dispatch({
              kind: 'failed',
              error: 'Unable to connect to the live session. Please refresh the page and try again.',
            })
            break
        }
      },
    })
    return () => {
      handle.close()
    }
  }, [sessionId, enabled, fingerprint, presenterToken, wantPresenter, handleMessage])

  const sendVote = useCallback(
    (optionId: string) => {
      const ws = wsRef.current
      if (!state.question) return
      const payload = {
        v: LIVE_PROTOCOL_VERSION,
        type: 'vote',
        data: { questionId: state.question.id, optionId },
        timestamp: Date.now(),
      }
      if (!sendWsJson(ws, payload)) {
        if (sessionId) enqueueOfflineVote(sessionId, payload)
      }
      dispatch({ kind: 'vote_sent', optionId })
    },
    [sessionId, state.question],
  )

  const requestState = useCallback(() => {
    sendWsJson(wsRef.current, { v: LIVE_PROTOCOL_VERSION, type: 'request_state', data: {}, timestamp: Date.now() })
  }, [])

  const sendAdvance = useCallback((): boolean => {
    // #1083: surface silent WS failures so Present can request_state / reconnect
    // instead of appearing to hang on "Next question".
    const ok = sendWsJson(wsRef.current, { v: LIVE_PROTOCOL_VERSION, type: 'advance', data: {}, timestamp: Date.now() })
    if (!ok) {
      dispatch({ kind: 'error', code: 'ws_not_open', message: 'Connection lost — reconnecting…' })
      sendWsJson(wsRef.current, { v: LIVE_PROTOCOL_VERSION, type: 'request_state', data: {}, timestamp: Date.now() })
    }
    return ok
  }, [])

  const sendBack = useCallback((): boolean => {
    const ok = sendWsJson(wsRef.current, { v: LIVE_PROTOCOL_VERSION, type: 'back', data: {}, timestamp: Date.now() })
    if (!ok) {
      dispatch({ kind: 'error', code: 'ws_not_open', message: 'Connection lost — reconnecting…' })
      sendWsJson(wsRef.current, { v: LIVE_PROTOCOL_VERSION, type: 'request_state', data: {}, timestamp: Date.now() })
    }
    return ok
  }, [])

  const sendPause = useCallback((): boolean => {
    return sendWsJson(wsRef.current, { v: LIVE_PROTOCOL_VERSION, type: 'pause', data: {}, timestamp: Date.now() })
  }, [])

  const sendResume = useCallback((): boolean => {
    return sendWsJson(wsRef.current, { v: LIVE_PROTOCOL_VERSION, type: 'resume', data: {}, timestamp: Date.now() })
  }, [])

  // COPILOT-06: presenter injects a copilot-drafted question into the live set.
  const sendAddQuestion = useCallback(
    (question: { kind: string; prompt: string; options: { label: string }[] }) => {
      sendWsJson(wsRef.current, {
        v: LIVE_PROTOCOL_VERSION,
        type: 'add_question',
        data: { question },
        timestamp: Date.now(),
      })
    },
    [],
  )

  const sendEnergizerActivate = useCallback((energizer: LiveEnergizerState) => {
    sendWsJson(wsRef.current, {
      v: LIVE_PROTOCOL_VERSION,
      type: 'energizer_activate',
      data: { energizer },
      timestamp: Date.now(),
    })
  }, [])

  const sendEnergizerAnswer = useCallback((energizerId: string, value: string) => {
    sendWsJson(wsRef.current, {
      v: LIVE_PROTOCOL_VERSION,
      type: 'energizer_answer',
      data: { energizerId, value },
      timestamp: Date.now(),
    })
  }, [])

  const sendEnergizerAdvance = useCallback((energizerId: string) => {
    sendWsJson(wsRef.current, {
      v: LIVE_PROTOCOL_VERSION,
      type: 'energizer_advance',
      data: { energizerId },
      timestamp: Date.now(),
    })
  }, [])

  // ── Captions (ADR-0051, FE-CAPTIONS-OVERLAY-01) ──────────────────────────

  const sendCaptionsStart = useCallback((sourceLocale: string) => {
    sendWsJson(wsRef.current, {
      v: LIVE_PROTOCOL_VERSION,
      type: 'captions_start',
      data: { sourceLocale },
      timestamp: Date.now(),
    })
  }, [])

  const sendCaptionsStop = useCallback(() => {
    sendWsJson(wsRef.current, {
      v: LIVE_PROTOCOL_VERSION,
      type: 'captions_stop',
      data: {},
      timestamp: Date.now(),
    })
  }, [])

  const sendCaptionsSetLocale = useCallback(
    (locale: 'en' | 'nl' | 'es' | 'de' | 'fr' | 'off') => {
      sendWsJson(wsRef.current, {
        v: LIVE_PROTOCOL_VERSION,
        type: 'captions_set_locale',
        data: { locale },
        timestamp: Date.now(),
      })
    },
    [],
  )

  const sendReactionSubmit = useCallback((emojiId: string) => {
    sendWsJson(wsRef.current, {
      v: LIVE_PROTOCOL_VERSION,
      type: 'reaction_submit',
      data: { emojiId },
      timestamp: Date.now(),
    })
  }, [])

  // ── XR (ADR-0066, XR-AVATAR-01) ───────────────────────────────────────────
  // Local participant's quantized pose. Caller (the lazy XR overlay) is
  // responsible for throttling the call cadence — this just forwards a frame.
  const sendXrAvatarSync = useCallback(
    (p: [number, number, number], q: [number, number, number, number]) => {
      sendWsJson(wsRef.current, {
        v: LIVE_PROTOCOL_VERSION,
        type: 'xr_avatar_sync',
        data: { p, q },
        timestamp: Date.now(),
      })
    },
    [],
  )

  return {
    state,
    sendVote,
    requestState,
    sendAdvance,
    sendBack,
    sendPause,
    sendResume,
    sendAddQuestion,
    sendEnergizerActivate,
    sendEnergizerAnswer,
    sendEnergizerAdvance,
    sendCaptionsStart,
    sendCaptionsStop,
    sendCaptionsSetLocale,
    sendReactionSubmit,
    sendXrAvatarSync,
  }
}
