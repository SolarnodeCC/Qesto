import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useCallback } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useQuotaUsage } from '../hooks/useQuotaUsage'
import { useLiveSession, type LivePollOption, type LiveSessionSummary } from '../hooks/useLiveSession'
import { useT } from '../i18n'
import { api, getAuthToken } from '../api/client'
import type { SessionDetail } from '../types/session'
import { useSoftTimer } from './present/useSoftTimer'
import { PresentInner } from './present/PresentInner'
import { CanvasThemeProvider } from '../components/CanvasThemeProvider'
import { useReactionsTicker } from '../components/ReactionsOverlay'
import { captionsReducer, CAPTIONS_INITIAL } from '../hooks/useCaptions'
import { reactionsReducer, REACTIONS_INITIAL } from '../hooks/useReactions'
import { readPersistedCaptionLocale, type CaptionLocale } from '../components/CaptionsLocalePicker'
import { useCopyToClipboard } from '../hooks/useCopyToClipboard'

/** REST bootstrap before opening the live WS (#1089). */
type PresentBootstrap =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; ended: false }
  | {
      status: 'ready'
      ended: true
      session: LiveSessionSummary
    }

// Minimum stage scale before the 1920×1080 canvas lets its type shrink further —
// below this, the container scrolls instead so text stays legible.
const STAGE_SCALE_FLOOR = 0.45

export default function Present() {
  const auth = useAuth()
  const t = useT('present')
  const { id } = useParams<{ id: string }>()
  const presenterToken = getAuthToken()
  const userId = auth.status === 'authenticated' ? auth.user.id : undefined
  const { data: quotaData } = useQuotaUsage(userId)
  const canExportCsv = quotaData?.quotas.features_unlocked.resultsExport === true

  // ── Captions state (FE-CAPTIONS-OVERLAY-01) ─────────────────────────────
  const [captionsState, captionsDispatch] = useReducer(captionsReducer, CAPTIONS_INITIAL)
  const [captionLocale, setCaptionLocale] = useState<CaptionLocale>(readPersistedCaptionLocale)
  // Plan gating: the server returns 403 with feature=liveCaptions when the plan
  // is insufficient. We surface it via the captions_plan_gate affordance.
  const [captionsPlanGated, setCaptionsPlanGated] = useState(false)
  const [reactionsState, reactionsDispatch] = useReducer(reactionsReducer, REACTIONS_INITIAL)
  const onReactionDelta = useCallback(
    (delta: { counts: Record<string, number>; total: number }) => {
      reactionsDispatch({ kind: 'delta', counts: delta.counts, total: delta.total })
    },
    [],
  )
  const onReactionsTick = useCallback((now: number) => {
    reactionsDispatch({ kind: 'tick', now })
  }, [])
  useReactionsTicker(reactionsState.total > 0, onReactionsTick)

  // #1089: fetch session status before opening WS so already-closed/archived
  // sessions never loop in connecting/reconnecting.
  const [bootstrap, setBootstrap] = useState<PresentBootstrap>({ status: 'loading' })
  useEffect(() => {
    if (!id) return
    let cancelled = false
    ;(async () => {
      const res = await api<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`)
      if (cancelled) return
      if (!res.ok) {
        setBootstrap({ status: 'error', message: res.error.message })
        return
      }
      const s = res.data.session
      if (s.status === 'closed' || s.status === 'archived') {
        setBootstrap({
          status: 'ready',
          ended: true,
          session: {
            id: s.id,
            code: s.code,
            title: s.title,
            // Wire shape only models live|closed; treat archived as closed for UI.
            status: 'closed',
          },
        })
        return
      }
      setBootstrap({ status: 'ready', ended: false })
    })()
    return () => {
      cancelled = true
    }
  }, [id])

  const sessionAlreadyEnded = bootstrap.status === 'ready' && bootstrap.ended
  const { state, sendAdvance, sendBack, sendPause, sendResume, sendAddQuestion, sendCaptionsStart, sendCaptionsStop, sendCaptionsSetLocale } = useLiveSession(
    id,
    {
      ...(presenterToken ? { presenterToken } : {}),
      // Cookie-only hosts still need presenter role; Join must never send this (#1072).
      asPresenter: true,
      enabled: !!id && bootstrap.status === 'ready' && !bootstrap.ended,
      onCaptionSegment: (seg) => captionsDispatch({ kind: 'segment', segment: seg }),
      onReactionDelta,
    },
  )
  const [closing, setClosing] = useState(false)
  const [closeError, setCloseError] = useState<string | null>(null)
  /** Optimistic closed flag — WS session_closed may lag the REST /close (#1083). */
  const [locallyClosed, setLocallyClosed] = useState(false)
  const { copied, copy: copyDisplayLink } = useCopyToClipboard()

  // ── Presenter controls (local state) ─────────────────────────────────────
  const [localPaused, setLocalPaused] = useState(false)
  const [hideTally, setHideTally] = useState(false)
  const [hideSentiment, setHideSentiment] = useState(true) // Default: sentiment hidden (off)
  const [minGate, setMinGate] = useState(0)
  const [shuffledOptions, setShuffledOptions] = useState<LivePollOption[]>([])
  const [timerInput, setTimerInput] = useState('2')
  const timer = useSoftTimer()

  const restSession = sessionAlreadyEnded && bootstrap.status === 'ready' ? bootstrap.session : null
  const displaySession = state.session ?? restSession
  const isClosed = locallyClosed || sessionAlreadyEnded || state.session?.status === 'closed'
  const isLive = state.connection === 'open' && !isClosed

  // Keep localPaused in sync with server state
  useEffect(() => { setLocalPaused(state.paused) }, [state.paused])

  // Reset shuffle when question changes
  useEffect(() => { setShuffledOptions([]) }, [state.question?.id])

  const baseOptions = state.question?.options ?? []
  const displayOptions = shuffledOptions.length > 0 ? shuffledOptions : baseOptions

  const ordered = useMemo(
    () => displayOptions.map((o) => ({ ...o, count: state.results.counts[o.id] ?? 0 })),
    [displayOptions, state.results.counts],
  )
  const tallyVisible = !hideTally && state.results.total >= minGate
  const showSentiment =
    state.role === 'presenter' &&
    state.question?.kind === 'open' &&
    state.sentiment !== null &&
    !hideSentiment
  const sentimentLabelKey =
    state.sentiment?.mood === 'positive'
      ? 'sentiment.positive'
      : state.sentiment?.mood === 'concerning'
        ? 'sentiment.concerning'
        : 'sentiment.neutral'

  const [scale, setScale] = useState(1)
  const [scaleClamped, setScaleClamped] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    function fit() {
      const container = containerRef.current
      if (!container || !stageRef.current) return
      const { width, height } = container.getBoundingClientRect()
      const natural = Math.min(width / 1920, height / 1080)
      const s = Math.max(STAGE_SCALE_FLOOR, natural)
      stageRef.current.style.transform = `scale(${s})`
      setScale(s)
      setScaleClamped(natural < STAGE_SCALE_FLOOR)
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  function handleCopyDisplayLink() {
    if (!displaySession?.code) return
    const url = `${window.location.origin}/display/${displaySession.code}`
    void copyDisplayLink(url)
  }

  async function handleClose() {
    if (!id) return
    setClosing(true)
    setCloseError(null)
    const res = await api<{ session: unknown; results: unknown }>(`/api/sessions/${encodeURIComponent(id)}/close`, {
      method: 'POST',
    })
    setClosing(false)
    if (!res.ok) {
      setCloseError(res.error.message)
      return
    }
    // #1083: flip closed immediately so Pause/Next disable without waiting on WS.
    setLocallyClosed(true)
  }

  function handleTogglePause() {
    if (localPaused) {
      sendResume()
      setLocalPaused(false)
    } else {
      sendPause()
      setLocalPaused(true)
    }
  }

  function handleShuffle() {
    const arr = [...baseOptions]
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
    setShuffledOptions(arr)
  }

  function handleStartTimer() {
    // An empty/invalid input used to yield NaN → a "NaN:NaN" timer that never stopped.
    const minutes = Number.parseFloat(timerInput)
    if (!Number.isFinite(minutes) || minutes <= 0) return
    const secs = Math.max(10, Math.min(600, Math.round(minutes * 60)))
    timer.start(secs)
  }

  // ── Captions handlers ────────────────────────────────────────────────────

  function handleToggleCaptions() {
    if (captionsState.active) {
      sendCaptionsStop()
      captionsDispatch({ kind: 'stop' })
    } else {
      // sourceLocale = the presenter's UI language (defaults to 'en').
      sendCaptionsStart('en')
      captionsDispatch({ kind: 'start' })
    }
  }

  function handleCaptionLocaleChange(locale: CaptionLocale) {
    setCaptionLocale(locale)
    captionsDispatch({ kind: 'set_locale', locale: locale === 'off' ? 'en' : locale })
    sendCaptionsSetLocale(locale)
  }

  // Detect plan-gate: if the WS error arrives mentioning liveCaptions, mark gated.
  // The real enforcement is server-side; this just updates the UI affordance.
  useEffect(() => {
    if (state.error?.includes('liveCaptions') || state.error?.includes('feature_not_available')) {
      setCaptionsPlanGated(true)
    }
  }, [state.error])

  if (auth.status === 'loading' || bootstrap.status === 'loading') {
    return <main className="min-h-screen flex items-center justify-center p-12 text-pulse-500">{t('loading')}</main>
  }
  if (auth.status === 'anonymous') return <Navigate to="/login" replace />
  if (bootstrap.status === 'error') {
    return (
      <main className="min-h-screen flex flex-col items-center justify-center gap-3 p-12 text-center">
        <p role="alert" className="text-red-600">{bootstrap.message}</p>
        <Link to="/dashboard" className="text-teal-600 hover:underline">
          {t('ctrl.dashboard')}
        </Link>
      </main>
    )
  }

  return (
    <CanvasThemeProvider>
      <PresentInner
        id={id}
        state={state}
        displaySession={displaySession}
        isLive={isLive}
        isClosed={isClosed}
        closing={closing}
        closeError={closeError}
        copied={copied}
        localPaused={localPaused}
        hideTally={hideTally}
        hideSentiment={hideSentiment}
        minGate={minGate}
        timerInput={timerInput}
        timer={timer}
        scale={scale}
        scaleClamped={scaleClamped}
        containerRef={containerRef}
        stageRef={stageRef}
        ordered={ordered}
        baseOptions={baseOptions}
        tallyVisible={tallyVisible}
        showSentiment={showSentiment}
        sentimentLabelKey={sentimentLabelKey}
        onBack={() => sendBack()}
        onAdvance={() => sendAdvance()}
        onClose={handleClose}
        onTogglePause={handleTogglePause}
        onToggleHideTally={() => setHideTally((v) => !v)}
        onToggleHideSentiment={() => setHideSentiment((v) => !v)}
        onShuffle={handleShuffle}
        onMinGateChange={(value) => setMinGate(value)}
        onTimerInputChange={(value) => setTimerInput(value)}
        onStartTimer={handleStartTimer}
        onCopyDisplayLink={handleCopyDisplayLink}
        sendAddQuestion={sendAddQuestion}
        captionsSegments={captionsState.segments}
        captionsActive={captionsState.active}
        captionsPlanGated={captionsPlanGated}
        captionLocale={captionLocale}
        onToggleCaptions={handleToggleCaptions}
        onCaptionLocaleChange={handleCaptionLocaleChange}
        reactionsParticles={reactionsState.particles}
        reactionsTotal={reactionsState.total}
        canExportCsv={canExportCsv}
      />
    </CanvasThemeProvider>
  )
}
