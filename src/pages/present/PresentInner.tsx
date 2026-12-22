import { Link } from 'react-router-dom'
import QRCode from 'react-qr-code'
import { Lock, Pause, Sparkles, Users } from 'lucide-react'
import { useLiveSession, type LivePollOption, type LiveSessionSummary } from '../../hooks/useLiveSession'
import { useT } from '../../i18n'
import { CopilotPanel } from '../../components/CopilotPanel'
import { useSoftTimer } from './useSoftTimer'
import { PresenterControls } from './PresenterControls'
import { SoftTimerArc } from './SoftTimerArc'
import { useCanvasTheme } from '../../hooks/useCanvasTheme'
import { AdaptiveVizResults } from '../../components/AdaptiveVizResults'
import { CaptionsOverlay } from '../../components/CaptionsOverlay'
import { ReactionsOverlay } from '../../components/ReactionsOverlay'
import type { CaptionSegment } from '../../hooks/useCaptions'
import type { CaptionLocale } from '../../components/CaptionsLocalePicker'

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
  reactionsParticles: import('../../hooks/useReactions').ReactionParticle[]
  reactionsTotal: number
  canExportCsv: boolean
}

export function PresentInner({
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
          {timer.running && <SoftTimerArc pct={timer.pct} remaining={timer.remaining} />}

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
