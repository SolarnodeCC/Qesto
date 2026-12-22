import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useCallback } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import QRCode from 'react-qr-code'
import { Lock, Pause, Sparkles, Users } from 'lucide-react'
import { useAuth } from '../hooks/useAuth'
import { useQuotaUsage } from '../hooks/useQuotaUsage'
import { useLiveSession, type LivePollOption, type LiveSessionSummary } from '../hooks/useLiveSession'
import { useT } from '../i18n'
import { CopilotPanel } from '../components/CopilotPanel'
import { api, getAuthToken } from '../api/client'
import type { SessionDetail } from '../types/session'
import { useSoftTimer } from './present/useSoftTimer'
import { PresenterControls } from './present/PresenterControls'
import { CanvasThemeProvider } from '../components/CanvasThemeProvider'
import { useCanvasTheme } from '../hooks/useCanvasTheme'
import { AdaptiveVizResults } from '../components/AdaptiveVizResults'
import { CaptionsOverlay } from '../components/CaptionsOverlay'
import { ReactionsOverlay, useReactionsTicker } from '../components/ReactionsOverlay'
import { captionsReducer, CAPTIONS_INITIAL, type CaptionSegment } from '../hooks/useCaptions'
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

// ── Inner component — consumes useCanvasTheme() within the provider ────────────

interface PresentInnerProps {
  id: string | undefined
  state: ReturnType<typeof useLiveSession>['state']
  displaySession: LiveSessionSummary | null
  isLive: boolean
  isClosed: boolean
  closing: boolean
  closeError: string | null
  copied: boolean
  localPaused: boolean
  hideTally: boolean
  hideSentiment: boolean
  minGate: number
  timerInput: string
  timer: ReturnType<typeof useSoftTimer>
  scale: number
  scaleClamped: boolean
  containerRef: React.RefObject<HTMLDivElement | null>
  stageRef: React.RefObject<HTMLDivElement | null>
  ordered: Array<{ id: string; label: string; count: number }>
  baseOptions: LivePollOption[]
  tallyVisible: boolean
  showSentiment: boolean
  sentimentLabelKey: string
  onBack: () => void
  onAdvance: () => void
  onClose: () => void
  onTogglePause: () => void
  onToggleHideTally: () => void
  onToggleHideSentiment: () => void
  onShuffle: () => void
  onMinGateChange: (v: number) => void
  onTimerInputChange: (v: string) => void
  onStartTimer: () => void
  onCopyDisplayLink: () => void
  sendAddQuestion: ReturnType<typeof useLiveSession>['sendAddQuestion']
  /** Captions */
  captionsSegments: CaptionSegment[]
  captionsActive: boolean
  captionsPlanGated: boolean
  captionLocale: CaptionLocale
  onToggleCaptions: () => void
  onCaptionLocaleChange: (locale: CaptionLocale) => void
  reactionsParticles: import('../hooks/useReactions').ReactionParticle[]
  reactionsTotal: number
  canExportCsv: boolean
}

function PresentInner({
  id,
  state,
  displaySession,
  isLive,
  isClosed,
  closing,
  closeError,
  copied,
  localPaused,
  hideTally,
  hideSentiment,
  minGate,
  timerInput,
  timer,
  scale,
  scaleClamped,
  containerRef,
  stageRef,
  ordered,
  baseOptions,
  tallyVisible,
  showSentiment,
  sentimentLabelKey,
  onBack,
  onAdvance,
  onClose,
  onTogglePause,
  onToggleHideTally,
  onToggleHideSentiment,
  onShuffle,
  onMinGateChange,
  onTimerInputChange,
  onStartTimer,
  onCopyDisplayLink,
  sendAddQuestion,
  captionsSegments,
  captionsActive,
  captionsPlanGated,
  captionLocale,
  onToggleCaptions,
  onCaptionLocaleChange,
  reactionsParticles,
  reactionsTotal,
  canExportCsv,
}: PresentInnerProps) {
  const t = useT('present')
  const { theme } = useCanvasTheme()

  // Reflect the session's real anonymity mode — never claim "Full anonymity"
  // when the host configured partial/none.
  const anonymity = displaySession?.anonymity
  const anonymityLabel =
    anonymity === 'full'
      ? t('anonymity_full')
      : anonymity === 'partial'
        ? t('anonymity_partial')
        : anonymity === 'zero_knowledge'
          ? t('anonymity_zero_knowledge')
          : null
  const connectionLabel = isClosed
    ? t('ctrl.closed')
    : state.connection === 'open'
      ? 'Live'
      : state.connection

  return (
    <div className="fixed inset-0 flex flex-col bg-[var(--surface-stage)] animate-page-enter">
      {/* COPILOT-05 — presenter-only live facilitator copilot (ADR-0046) */}
      <CopilotPanel sessionId={id} enabled={state.role === 'presenter' && isLive} onAddQuestion={sendAddQuestion} />
      {/* ── 1920×1080 letterboxed stage ────────────────────────────────────── */}
      <div
        ref={containerRef}
        className={
          scaleClamped
            ? 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex items-start justify-center'
            : 'flex-1 min-h-0 overflow-hidden flex items-center justify-center'
        }
      >
        <div style={{ width: scale * 1920, height: scale * 1080, flexShrink: 0 }}>
        <div
          ref={stageRef}
          className="w-[1920px] h-[1080px] origin-top-left relative overflow-hidden"
          id="main"
          data-canvas-theme={theme}
          style={{
            background: 'var(--canvas-bg)',
            fontFamily: 'var(--canvas-font-body)',
            color: 'var(--canvas-text)',
            lineHeight: 'var(--canvas-line-height, 1.6)',
            letterSpacing: 'var(--canvas-letter-spacing, 0em)',
          }}
        >
          {/* Background glow */}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                'radial-gradient(1400px 700px at 10% -10%, rgba(20,184,166,0.08), transparent 60%), radial-gradient(1200px 600px at 95% 110%, rgba(139,92,246,0.08), transparent 60%)',
            }}
          />

          {/* Top accent bar */}
          <div className="absolute top-0 left-0 right-0 h-1.5" style={{ background: 'var(--gradient-brand)' }} />

          {/* All done overlay */}
          {state.allDone && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center" style={{ background: 'var(--gradient-brand)' }}>
              <div className="text-[120px] mb-8" aria-hidden="true">🎉</div>
              <h2 className="font-[family-name:var(--canvas-font-display,var(--font-display))] font-bold text-[80px] leading-[1.1] tracking-[-0.02em] text-white text-center [text-wrap:balance]">
                {t('allDone.heading')}
              </h2>
              <p className="mt-8 text-[32px] text-white/80 font-medium">
                {displaySession?.title}
              </p>
              <div className="mt-24 flex items-center gap-3 text-[26px] text-white/70 font-medium">
                <Users size={28} className="text-white/60" aria-hidden="true" />
                {state.participants} {t('participant', { count: state.participants })} {t('connectedLabel')}
              </div>
            </div>
          )}

          {/* Paused overlay */}
          {localPaused && !state.allDone && !isClosed && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/40 backdrop-blur-sm">
              <div className="flex items-center gap-4 rounded-2xl px-16 py-8 shadow-2xl" style={{ background: 'var(--canvas-surface)' }}>
                <Pause size={36} className="text-amber-500" aria-hidden="true" />
                <span className="font-bold text-[40px] tracking-tight" style={{ color: 'var(--canvas-text)' }}>{t('votingPaused')}</span>
              </div>
            </div>
          )}

          {/* Soft timer arc */}
          {timer.running && (
            <div className="absolute top-[20px] right-[64px] z-10 flex items-center gap-3">
              <div className="relative w-[60px] h-[60px]">
                <svg viewBox="0 0 60 60" className="w-full h-full -rotate-90">
                  <circle cx="30" cy="30" r="26" fill="none" stroke="var(--canvas-border)" strokeWidth="5" />
                  <circle
                    cx="30" cy="30" r="26" fill="none"
                    stroke={timer.pct > 0.25 ? 'var(--canvas-accent)' : '#EF4444'}
                    strokeWidth="5"
                    strokeDasharray={`${2 * Math.PI * 26}`}
                    strokeDashoffset={`${2 * Math.PI * 26 * (1 - timer.pct)}`}
                    strokeLinecap="round"
                    className="transition-[stroke-dashoffset] duration-1000"
                  />
                </svg>
                <span className="absolute inset-0 flex items-center justify-center text-[14px] font-bold tabular-nums" style={{ color: 'var(--canvas-text)' }}>
                  {Math.floor(timer.remaining / 60)}:{String(timer.remaining % 60).padStart(2, '0')}
                </span>
              </div>
            </div>
          )}

          {/* ── Top bar ── */}
          <div className="absolute top-[44px] left-[64px] right-[64px] flex items-center justify-between z-10">
            <div className="flex items-center gap-3 font-[family-name:var(--canvas-font-display,var(--font-display))] font-bold text-[28px] tracking-[-0.02em]" style={{ color: 'var(--canvas-text)' }}>
              <img src="/favicon.svg" alt="" width={40} height={40} />
              Qesto
            </div>
            <div className="flex gap-7 items-center text-[20px] font-medium" style={{ color: 'var(--canvas-text-muted)' }}>
              {displaySession && <span>{displaySession.title}</span>}
              <span className="w-px h-6" style={{ background: 'var(--canvas-border)' }} aria-hidden="true" />
              <span
                className={`flex items-center gap-2.5 font-semibold ${isLive ? '' : 'opacity-60'}`}
                style={{ color: 'var(--canvas-text)' }}
                data-testid="present-connection-status"
              >
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{
                    background: isLive ? 'var(--canvas-accent)' : 'var(--canvas-text-muted)',
                    ...(isLive ? { animation: 'pulse 1.8s infinite', boxShadow: '0 0 0 0 rgba(34,197,94,0.5)' } : {}),
                  }}
                  aria-hidden="true"
                />
                {connectionLabel}
              </span>
              {showSentiment && state.sentiment && (
                <>
                  <span className="w-px h-6" style={{ background: 'var(--canvas-border)' }} aria-hidden="true" />
                  <span
                    className="flex items-center gap-2 rounded-full px-4 py-1 text-[16px] font-semibold"
                    style={{
                      background: 'color-mix(in srgb, var(--canvas-accent) 12%, transparent)',
                      color: 'var(--canvas-accent)',
                    }}
                    title={t('sentiment.hint', { count: state.sentiment.sampleSize })}
                  >
                    <Sparkles size={18} aria-hidden="true" />
                    {t(sentimentLabelKey)}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* ── Question header ── */}
          <div className="absolute top-[144px] left-[64px] right-[600px] z-10">
            <div className="text-[24px] font-bold tracking-[0.12em] uppercase mb-6" style={{ color: 'var(--canvas-accent)' }}>
              {state.question ? 'Question' : 'Waiting for question'}
            </div>
            <h1
              className="font-[family-name:var(--canvas-font-display,var(--font-display))] font-bold text-[96px] leading-[1.05] tracking-[-0.02em] [text-wrap:balance] m-0"
              style={{ color: 'var(--canvas-text)', lineHeight: 'var(--canvas-line-height, 1.05)' }}
            >
              {state.question?.prompt ?? (isClosed ? t('ctrl.closed') : t('connectingToRoom'))}
            </h1>
            <div className="mt-6 text-[26px] flex gap-9" style={{ color: 'var(--canvas-text-muted)' }}>
              <span className="flex items-center gap-2">
                <Users size={20} style={{ color: 'var(--canvas-accent)' }} aria-hidden="true" />
                {state.participants} {t('participant', { count: state.participants })}
              </span>
              <span className="flex items-center gap-2">
                {state.results.total} {t('vote', { count: state.results.total })}
              </span>
              {anonymityLabel && (
                <span className="flex items-center gap-2">
                  <Lock size={20} style={{ color: 'var(--canvas-accent)' }} aria-hidden="true" />
                  {anonymityLabel}
                </span>
              )}
            </div>
          </div>

          {/* ── Results: adaptive viz (CANVAS-ADAPTIVE-VIZ-01) ── */}
          <div className="absolute top-[460px] left-[64px] right-[600px] max-h-96 overflow-y-auto z-10">
            <AdaptiveVizResults
              options={ordered}
              total={state.results.total}
              questionKind={state.question?.kind}
              tallyHidden={!tallyVisible}
              textCounts={state.results.counts}
            />
          </div>

          {/* ── Join panel ── */}
          <div
            className="absolute right-[64px] top-[144px] w-[440px] p-9 rounded-[32px] shadow-elevated z-10"
            style={{ background: 'var(--canvas-surface)', border: '1px solid var(--canvas-border)' }}
          >
            <h3 className="text-[16px] font-bold tracking-[0.1em] uppercase mb-3" style={{ color: 'var(--canvas-accent)' }}>
              {t('joinThisSession')}
            </h3>
            {displaySession && (
              <div className="font-mono text-[20px] font-medium mb-4" style={{ color: 'var(--canvas-text-muted)' }}>
                qesto.cc/join
              </div>
            )}
            {displaySession && (
              <div
                className="font-mono text-[52px] font-medium tracking-[0.12em] leading-none mb-6 bg-clip-text text-transparent"
                style={{ backgroundImage: 'var(--gradient-brand)' }}
              >
                {displaySession.code}
              </div>
            )}
            {displaySession && (
              <div
                className="w-full aspect-square rounded-[16px] p-3.5"
                style={{ background: 'var(--canvas-bg)', border: '1px solid var(--canvas-border)' }}
                aria-label="QR code to join session"
              >
                <QRCode
                  value={`${window.location.origin}/j/${displaySession.code}`}
                  size={368}
                  style={{ display: 'block', width: '100%', height: 'auto' }}
                />
              </div>
            )}
            <div className="mt-6 text-[18px] text-center" style={{ color: 'var(--canvas-text-muted)' }}>
              <span
                className="font-[family-name:var(--canvas-font-display,var(--font-display))] font-bold text-[26px] tracking-[-0.01em]"
                style={{ color: 'var(--canvas-text)' }}
              >
                {state.participants}
              </span>{' '}
              {t('participant', { count: state.participants })} {t('connectedLabel')}
            </div>
          </div>

          {state.energizer?.leaderboard && state.energizer.leaderboard.length > 0 && (
            <div
              className="absolute right-[64px] top-[700px] w-[440px] p-7 rounded-[24px] shadow-elevated z-10"
              style={{ background: 'var(--canvas-surface)', border: '1px solid var(--canvas-border)' }}
            >
              <h3 className="text-[16px] font-bold tracking-[0.1em] uppercase text-orange-700 mb-4">
                {t('leaderboard.title')}
              </h3>
              <ol className="space-y-2">
                {state.energizer.leaderboard.slice(0, 5).map((entry) => (
                  <li
                    key={entry.voterId}
                    className="grid grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl px-4 py-3"
                    style={{ background: 'var(--canvas-bg)' }}
                  >
                    <span
                      className="font-[family-name:var(--canvas-font-display,var(--font-display))] font-bold text-[24px] tabular-nums"
                      style={{ color: 'var(--canvas-text)' }}
                    >
                      {entry.rank}
                    </span>
                    <span className="text-[18px] font-semibold truncate" style={{ color: 'var(--canvas-text)' }}>
                      {entry.label}
                    </span>
                    <span className="text-[18px] font-bold text-orange-600 tabular-nums">{entry.score}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {/* WS / close errors */}
          {state.error && (
            <p role="alert" className="absolute top-[1020px] left-[64px] text-sm text-red-600 z-10">
              {state.error}
            </p>
          )}

          {/* Live captions overlay — FE-CAPTIONS-OVERLAY-01 */}
          <CaptionsOverlay segments={captionsSegments} active={captionsActive} />

          {/* Live reactions overlay — FE-REACTIONS-RENDER-01 */}
          <ReactionsOverlay particles={reactionsParticles} total={reactionsTotal} active={reactionsTotal > 0} />

          {/* ── Bottom chrome (display only — controls are in presenter panel) ── */}
          <div
            className="absolute bottom-[36px] left-[64px] right-[64px] flex justify-between items-center pt-8 z-10 text-[18px] pointer-events-none"
            style={{ borderTop: '1px solid var(--canvas-border)', color: 'var(--canvas-text-muted)' }}
          >
            <div className="flex items-center gap-4">
              {isClosed && id ? (
                <Link
                  to={`/sessions/${id}/results`}
                  className="pointer-events-auto inline-flex items-center gap-2.5 px-4 py-2.5 rounded-full text-[16px] font-semibold hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
                  style={{
                    background: 'color-mix(in srgb, var(--canvas-accent) 10%, transparent)',
                    color: 'var(--canvas-accent)',
                    border: '1px solid color-mix(in srgb, var(--canvas-accent) 30%, transparent)',
                  }}
                  data-testid="present-results-link"
                >
                  <Sparkles size={16} aria-hidden="true" />
                  {t('resultsReady')}
                  <span aria-hidden="true">·</span>
                  {t('ctrl.viewResults')}
                </Link>
              ) : (
                <div
                  className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-full text-[16px] font-semibold"
                  style={{
                    background: 'color-mix(in srgb, var(--canvas-accent) 10%, transparent)',
                    color: 'var(--canvas-accent)',
                    border: '1px solid color-mix(in srgb, var(--canvas-accent) 30%, transparent)',
                  }}
                >
                  <Sparkles size={16} aria-hidden="true" />
                  {t('resultsAvailableWhenClosed')}
                </div>
              )}
              {/* #1083: accurate progress for any question count (no 4-dot cap). */}
              {state.questionTotal > 0 && (
                <div
                  className="inline-flex items-center gap-2 text-[16px] font-semibold tabular-nums"
                  style={{ color: 'var(--canvas-text-muted)' }}
                  aria-label={t('progressAria', {
                    current: String(Math.min(state.questionIndex + 1, state.questionTotal)),
                    total: String(state.questionTotal),
                  })}
                >
                  {state.questionTotal <= 12 ? (
                    <span className="inline-flex items-center gap-1.5" aria-hidden="true">
                      {Array.from({ length: state.questionTotal }, (_, i) => (
                        <span
                          key={i}
                          className="inline-block w-2.5 h-2.5 rounded-full"
                          style={{
                            background:
                              i <= state.questionIndex
                                ? 'var(--canvas-accent)'
                                : 'color-mix(in srgb, var(--canvas-text-muted) 35%, transparent)',
                          }}
                        />
                      ))}
                    </span>
                  ) : null}
                  <span>
                    {Math.min(state.questionIndex + 1, state.questionTotal)} / {state.questionTotal}
                  </span>
                </div>
              )}
            </div>
            {anonymityLabel && (
              <div className="flex items-center gap-2 font-medium" style={{ color: 'var(--canvas-text-muted)' }}>
                <Lock size={18} style={{ color: 'var(--canvas-accent)' }} aria-hidden="true" />
                {anonymityLabel}
              </div>
            )}
          </div>
        </div>
        </div>
      </div>

      {/* ── Presenter control panel ───────────────────────────────────────── */}
      <PresenterControls
        id={id}
        isLive={isLive}
        isClosed={isClosed}
        closing={closing}
        closeError={closeError}
        allDone={state.allDone}
        questionIndex={state.questionIndex}
        questionKind={state.question?.kind}
        sessionCode={displaySession?.code}
        hasSession={!!displaySession}
        localPaused={localPaused}
        hideTally={hideTally}
        hideSentiment={hideSentiment}
        baseOptionsLength={baseOptions.length}
        minGate={minGate}
        timerInput={timerInput}
        timer={timer}
        copied={copied}
        canExportCsv={canExportCsv}
        onBack={onBack}
        onAdvance={onAdvance}
        onClose={onClose}
        onTogglePause={onTogglePause}
        onToggleHideTally={onToggleHideTally}
        onToggleHideSentiment={onToggleHideSentiment}
        onShuffle={onShuffle}
        onMinGateChange={onMinGateChange}
        onTimerInputChange={onTimerInputChange}
        onStartTimer={onStartTimer}
        onCopyDisplayLink={onCopyDisplayLink}
        captionsActive={captionsActive}
        captionsPlanGated={captionsPlanGated}
        onToggleCaptions={onToggleCaptions}
        captionLocale={captionLocale}
        onCaptionLocaleChange={onCaptionLocaleChange}
      />
    </div>
  )
}
