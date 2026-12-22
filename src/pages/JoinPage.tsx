// Voter entry point. The URL is `/j/:code` — a 6-char join code. We look up
// the live session id via the public `/api/sessions/by-code/:code` endpoint
// then open a WebSocket to the DO for real-time voting.

import { getDeviceId } from '../lib/device-id'
import { Suspense, lazy, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { AlertCircle, Loader2 } from 'lucide-react'
import type { SessionLookupByCode } from '@/types/session'
import { applyBrandingCssVars, tryCacheJoinSession, readCachedJoinSession } from '../lib/branding'
import { api } from '../api/client'
import { useLiveSession } from '../hooks/useLiveSession'
import {
  LiveQuickFingerPanel,
  LiveTeamQuizPanel,
  LiveEmojiPollPanel,
  LiveWordCloudPanel,
} from './join/LiveEnergizerPanels'
import { useT } from '../i18n'
import { WaitingScreen } from './join/WaitingScreen'
import { JoinLanding } from './join/JoinLanding'
import { SessionEndedCard } from './join/SessionEndedCard'
import { QuestionVoteInput } from './join/QuestionVoteInput'
import { PostVoteResults } from './join/PostVoteResults'
import { ReactionsOverlay, useReactionsTicker } from '../components/ReactionsOverlay'
import { reactionsReducer, REACTIONS_INITIAL } from '../hooks/useReactions'
import type { XrAvatarSync } from '../hooks/useLiveSession'
import { useWebXrSupport } from '../xr/useWebXrSupport'
import ParticipantShell from '../layouts/ParticipantShell'
import { Button } from '../ui/components'

// XR-SPATIAL-01 / XR-AVATAR-01 (ADR-0066): lazy-loaded so the immersive beta
// module never lands in the critical bundle. Mounted only when the user
// clicks the opt-in "Enter immersive mode (beta)" button, which itself is
// only rendered when the DO has advertised the `'xr'` feature.
const XrSessionOverlay = lazy(() => import('../xr/XrSessionOverlay'))

type Lookup =
  | { status: 'loading' }
  | { status: 'waiting'; sessionId: string; title: string }
  | { status: 'ready'; sessionId: string; title: string }
  | { status: 'error'; message: string }

export default function JoinPage() {
  const { code } = useParams<{ code: string }>()
  const [lookup, setLookup] = useState<Lookup>({ status: 'loading' })
  const t = useT('join')
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const lookupCode = useCallback(async (c: string, silent = false) => {
    const res = await api<SessionLookupByCode>(
      `/api/sessions/by-code/${encodeURIComponent(c.toUpperCase())}`,
    )
    if (res.ok) {
      if (res.data.branding) applyBrandingCssVars(res.data.branding)
      tryCacheJoinSession(c, res.data)
      if (res.data.status === 'live') {
        if (pollRef.current) {
          clearInterval(pollRef.current)
          pollRef.current = null
        }
        setLookup({ status: 'ready', sessionId: res.data.id, title: res.data.title })
      } else if (!silent) {
        setLookup({ status: 'waiting', sessionId: res.data.id, title: res.data.title })
      }
    } else if (!silent) {
      const cached = readCachedJoinSession(c)
      if (cached && typeof cached.id === 'string') {
        setLookup({
          status: cached.status === 'live' ? 'ready' : 'waiting',
          sessionId: String(cached.id),
          title: typeof cached.title === 'string' ? cached.title : 'Session',
        })
        return
      }
      setLookup({ status: 'error', message: res.error.message })
    }
  }, [])

  useEffect(() => {
    if (!code) return
    lookupCode(code as string)
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current)
        pollRef.current = null
      }
    }
  }, [code, lookupCode])

  useEffect(() => {
    if (lookup.status !== 'waiting' || !code) return
    if (pollRef.current) clearInterval(pollRef.current)
    pollRef.current = setInterval(() => {
      lookupCode(code, true)
    }, 3000)
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current)
        pollRef.current = null
      }
    }
  }, [lookup.status, code, lookupCode])

  if (!code) return <JoinLanding />

  if (lookup.status === 'loading') {
    return (
      <ParticipantShell title={t('looking_up')} maxWidth="sm">
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-pulse-500 dark:text-[var(--text-muted)]">
          <Loader2 size={32} className="animate-spin text-teal-500" aria-hidden="true" />
          <span className="text-sm" role="status">{t('looking_up')}</span>
        </div>
      </ParticipantShell>
    )
  }

  if (lookup.status === 'waiting') {
    return <WaitingScreen code={code} lookup={lookup} />
  }

  if (lookup.status === 'error') {
    return (
      <ParticipantShell title={t('not_found_title')} subtitle={t('not_found_help')} maxWidth="sm">
        <div className="flex flex-col items-center text-center space-y-4 py-8">
          <div className="w-24 h-24 rounded-full bg-red-50 dark:bg-red-950/30 flex items-center justify-center">
            <AlertCircle size={20} className="text-red-500" aria-hidden="true" />
          </div>
          <div className="flex items-center gap-3">
            <Button
              type="button"
              onClick={() => { setLookup({ status: 'loading' }); lookupCode(code) }}
            >
              {t('try_again')}
            </Button>
            <a
              href="/"
              className="text-sm text-teal-600 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded"
            >
              {t('back_to_home')}
            </a>
          </div>
        </div>
      </ParticipantShell>
    )
  }

  return <Voter sessionId={lookup.sessionId} title={lookup.title} />
}


function Voter({ sessionId, title }: { sessionId: string; title: string }) {
  const [reactionsState, reactionsDispatch] = useReducer(reactionsReducer, REACTIONS_INITIAL)
  const onReactionDelta = useCallback(
    (delta: { counts: Record<string, number>; total: number }) => {
      reactionsDispatch({ kind: 'delta', counts: delta.counts, total: delta.total })
    },
    [],
  )
  const onTick = useCallback((now: number) => {
    reactionsDispatch({ kind: 'tick', now })
  }, [])
  useReactionsTicker(reactionsState.total > 0, onTick)

  // XR-AVATAR-01 (ADR-0066): merged avatar batches arrive as a ServerMessage,
  // not core LiveState, so the lazy XR module is the only consumer and the
  // critical path's state shape stays unchanged when XR is off.
  const [xrAvatars, setXrAvatars] = useState<XrAvatarSync['avatars']>([])
  const onXrAvatarSync = useCallback((sync: XrAvatarSync) => {
    setXrAvatars(sync.avatars)
  }, [])

  const tXr = useT('xr')

  // Per-browser id so participants behind one shared IP stay distinct voters.
  const deviceId = useMemo(() => getDeviceId(), [])

  const { state, sendVote, sendEnergizerAnswer, sendReactionSubmit, sendXrAvatarSync } = useLiveSession(sessionId, {
    enabled: true,
    fingerprint: deviceId,
    onReactionDelta,
    onXrAvatarSync,
  })

  // Opt-in only — never a gate. The button is rendered solely when the DO has
  // advertised the `'xr'` capability for this (non-ZK) session; the overlay
  // mounts only after an explicit click. The capability gate (real WebXR
  // device detection, ADR-0066 D5 / FE-XR-LAUNCHER-01) is independent of the
  // flag gate above and only changes the button's label/affordance and
  // whether the overlay shows the fallback notice — it never hides the
  // button or blocks the 2D path.
  const xrAvailable = state.features.includes('xr')
  const webXrSupport = useWebXrSupport()
  const isWebXrCapable = webXrSupport === 'supported'
  const [xrOpen, setXrOpen] = useState(false)
  const xrEnterButtonRef = useRef<HTMLButtonElement>(null)
  const openXr = useCallback(() => setXrOpen(true), [])
  const closeXr = useCallback(() => {
    setXrOpen(false)
    // Return focus to the launching control so closing the overlay never
    // strands keyboard users (ADR-0066: dismissible, no focus trap on exit).
    window.setTimeout(() => xrEnterButtonRef.current?.focus(), 0)
  }, [])
  const isEnded = state.session?.status === 'closed' || state.connection === 'closed'
  const t = useT('join')
  const [myVotes, setMyVotes] = useState<string[]>([])
  const questionKind = state.question?.kind ?? 'poll'
  // Upvote stays incremental (each click is a vote). Multi-select uses an
  // explicit Submit (#1084) so it shares the same hasVoted confirmation path
  // as poll/open once the voter confirms.
  const isIncrementalMultiVote = questionKind === 'upvote'
  const hasVoted = !isIncrementalMultiVote && myVotes.length > 0

  // Energizers arrive over the WebSocket only (`state.energizer`) — the REST
  // polling plane was auth-gated and 401'd for anonymous participants
  // (audit E-2); the DO is the single participant-facing energizer plane.

  const prevQuestionIdRef = useRef<string | null>(null)
  const [countdown, setCountdown] = useState<number | null>(null)
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    const newId = state.question?.id ?? null
    const oldId = prevQuestionIdRef.current
    if (newId && oldId && newId !== oldId) {
      setCountdown(3)
      if (countdownRef.current) clearInterval(countdownRef.current)
      countdownRef.current = setInterval(() => {
        setCountdown((c) => {
          if (c === null || c <= 1) {
            if (countdownRef.current) clearInterval(countdownRef.current)
            return null
          }
          return c - 1
        })
      }, 1000)
    }
    prevQuestionIdRef.current = newId
    return () => {
      if (countdownRef.current) clearInterval(countdownRef.current)
    }
  }, [state.question?.id])

  useEffect(() => {
    setMyVotes([])
  }, [state.question?.id])

  // The server rejected the last vote (paused, closed, out of date…): roll back
  // the optimistic "voted" state so the participant can vote again instead of
  // being told they voted when nothing was counted.
  // (Adjust-state-during-render pattern: no effect, no cascading render.)
  const rejectionSeq = state.voteRejection?.seq ?? 0
  const [seenRejectionSeq, setSeenRejectionSeq] = useState(rejectionSeq)
  if (rejectionSeq !== seenRejectionSeq) {
    setSeenRejectionSeq(rejectionSeq)
    if (rejectionSeq > 0) setMyVotes((prev) => prev.slice(0, -1))
  }

  function handleVote(optionId: string) {
    sendVote(optionId)
    setMyVotes((prev) => [...prev, optionId])
  }

  const options = state.question?.options ?? []
  const ordered = useMemo(
    () => options.map((o) => ({ ...o, count: state.results.counts[o.id] ?? 0 })),
    [options, state.results.counts],
  )
  const maxCount = ordered.reduce((m, o) => Math.max(m, o.count), 0)

  const connectionLabel =
    state.connection === 'open'
      ? null
      : state.connection === 'reconnecting'
      ? t('reconnecting', { attempt: state.reconnectAttempts, total: 5 })
      : state.connection === 'failed'
      ? t('connection_lost')
      : state.connection === 'connecting'
      ? t('connecting')
      : null

  return (
    <main id="main" className="relative min-h-screen bg-white dark:bg-[var(--color-bg)] flex flex-col">
      <ReactionsOverlay
        particles={reactionsState.particles}
        total={reactionsState.total}
        active={reactionsState.total > 0 || questionKind === 'reaction'}
      />
      {/* Live voter chrome — shell migration deferred (Days 61+); tokens aligned Day 60 */}
      <div className="h-1 bg-gradient-to-br from-teal-500 to-violet-500" aria-hidden="true" />
      <div className="border-b border-pulse-100 dark:border-[var(--color-border)] px-6 py-3 flex items-center justify-between">
        <span className="font-[family-name:var(--font-display)] font-bold text-[18px] tracking-[-0.02em] text-pulse-900 dark:text-[var(--text-primary)]">Qesto</span>
        {state.connection === 'open' ? (
          <span className="flex items-center gap-1.5 text-xs text-pulse-500 dark:text-[var(--text-secondary)]">
            <span className="w-1.5 h-1.5 rounded-full bg-teal-500 animate-pulse" aria-hidden="true" />
            {t('participants_label', { count: state.participants })}
          </span>
        ) : connectionLabel ? (
          <span className="text-xs text-amber-600">{connectionLabel}</span>
        ) : null}
        {xrAvailable && (
          <button
            ref={xrEnterButtonRef}
            type="button"
            onClick={openXr}
            title={isWebXrCapable ? tXr('enter_button_hint') : tXr('enter_button_fallback_hint')}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-teal-500/40 bg-teal-50 dark:bg-teal-900/20 px-3 text-xs font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
          >
            {isWebXrCapable ? tXr('enter_button') : tXr('enter_button_fallback')}
          </button>
        )}
      </div>

      <div className="flex-1 max-w-lg w-full mx-auto px-6 py-12 flex flex-col gap-8">
        <h1 tabIndex={-1} className="text-2xl font-semibold text-pulse-900 dark:text-[var(--text-primary)] focus:outline-none">
          {title}
        </h1>

        {/* Zero-knowledge trust badge */}
        {state.session?.anonymity === 'zero_knowledge' && (
          <div
            role="status"
            aria-label={t('trust_badge')}
            className="flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-800 dark:border-teal-700 dark:bg-teal-900/20 dark:text-teal-300"
          >
            <svg aria-hidden="true" className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.955 11.955 0 003 12c0 6.627 5.373 12 12 12s12-5.373 12-12c0-2.027-.505-3.938-1.396-5.617" />
            </svg>
            <span>{t('trust_badge')}</span>
          </div>
        )}

        {/* Connecting skeleton */}
        {state.connection === 'connecting' && (
          <div className="space-y-3 animate-pulse">
            <div className="h-6 bg-pulse-100 dark:bg-white/10 rounded w-3/4" />
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 bg-pulse-100 dark:bg-white/10 rounded-xl" />
            ))}
          </div>
        )}

        {/* Inter-question countdown */}
        {countdown !== null && (
          <div className="flex flex-col items-center justify-center gap-3 py-12" aria-live="polite" aria-atomic="true">
            <p className="text-sm text-pulse-500 dark:text-[var(--text-secondary)]">{t('get_ready')}</p>
            <div className="text-6xl font-bold text-teal-600 tabular-nums">{countdown}</div>
            <p className="text-xs text-pulse-500 dark:text-[var(--text-muted)]">{t('next_question_countdown', { seconds: countdown })}</p>
          </div>
        )}

        {/* All questions done */}
        {state.allDone && !isEnded && countdown === null && (
          <div className="flex flex-col items-center justify-center gap-4 py-24 text-center">
            <div className="text-6xl" aria-hidden="true">🎉</div>
            <h2 className="text-2xl font-bold text-pulse-900 dark:text-[var(--text-primary)]">{t('allDone.heading')}</h2>
            <p className="text-sm text-pulse-500 dark:text-[var(--text-secondary)]">{title}</p>
          </div>
        )}

        {/* Session ended */}
        {isEnded && countdown === null && (
          <SessionEndedCard ordered={ordered} maxCount={maxCount} resultsTotal={state.results.total} />
        )}

        {/* Active energizer — live WS state */}
        {!isEnded && state.energizer?.kind === 'quick_finger' && countdown === null && (
          <LiveQuickFingerPanel
            energizer={state.energizer}
            voterId={state.voterId}
            onAnswer={sendEnergizerAnswer}
          />
        )}

        {!isEnded && state.energizer?.kind === 'team_quiz' && countdown === null && (
          <LiveTeamQuizPanel
            energizer={state.energizer}
            voterId={state.voterId}
            onAnswer={sendEnergizerAnswer}
          />
        )}

        {!isEnded && state.energizer?.kind === 'emoji_poll' && countdown === null && (
          <LiveEmojiPollPanel
            energizer={state.energizer}
            voterId={state.voterId}
            onAnswer={sendEnergizerAnswer}
          />
        )}

        {!isEnded && state.energizer?.kind === 'word_cloud' && countdown === null && (
          <LiveWordCloudPanel
            energizer={state.energizer}
            voterId={state.voterId}
            onAnswer={sendEnergizerAnswer}
          />
        )}

        {/* Active question — hide during countdown */}
        {!isEnded && state.question && countdown === null && (
          <section className="space-y-4" aria-labelledby="question-heading">
            <h2 id="question-heading" className="text-lg font-medium text-pulse-900 dark:text-[var(--text-primary)]">
              {state.question.prompt}
            </h2>

            {/* Paused banner */}
            {state.paused && (
              <div className="flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-700" role="status">
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="shrink-0">
                  <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                </svg>
                {t('voting_paused')}
              </div>
            )}

            {/* Inline reconnect notice — the disabled vote controls below would
                otherwise look tappable with no explanation (offline state). */}
            {!state.paused && state.connection !== 'open' && (
              <div className="flex items-center gap-2 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 px-4 py-3 text-sm text-amber-700 dark:text-amber-300" role="status" aria-live="polite">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0" aria-hidden="true" />
                {t('vote_unavailable_offline')}
              </div>
            )}

            {!state.paused && (
              <QuestionVoteInput
                questionKind={questionKind}
                hasVoted={hasVoted}
                canVote={state.connection === 'open'}
                myVotes={myVotes}
                options={state.question.options}
                results={state.results}
                onVote={handleVote}
                onReaction={sendReactionSubmit}
              />
            )}

            {hasVoted && (
              <PostVoteResults
                questionKind={questionKind}
                ordered={ordered}
                resultsTotal={state.results.total}
                myVotes={myVotes}
              />
            )}
          </section>
        )}

        {state.error && (
          <p role="alert" className="text-sm text-red-600">
            {state.error}
          </p>
        )}
      </div>

      {/* XR-SPATIAL-01 / XR-AVATAR-01 (ADR-0066): lazy-mounted only after opt-in.
          Never blocks the 2D path above — Suspense fallback is a minimal status
          line, not a full-page blocker, since the 2D UI keeps running underneath. */}
      {xrOpen && (
        <Suspense
          fallback={
            <div
              role="status"
              aria-live="polite"
              className="fixed inset-0 z-[60] flex items-center justify-center bg-[var(--surface-stage)]/95 text-white text-sm"
            >
              {tXr('connecting')}
            </div>
          }
        >
          <XrSessionOverlay
            question={state.question}
            avatars={xrAvatars}
            onSendPose={sendXrAvatarSync}
            onClose={closeXr}
            isWebXrCapable={isWebXrCapable}
          />
        </Suspense>
      )}
    </main>
  )
}
