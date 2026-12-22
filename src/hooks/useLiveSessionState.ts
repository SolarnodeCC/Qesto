// Client-side WebSocket state machine for LIVE sessions.
//
// Pattern: reducer + shared reconnecting-WS transport (liveSessionWsTransport).
// Reconnect uses exponential backoff (1s, 2s, 4s, 8s, 16s) capped at 5
// attempts. Server is single source of truth — we always rehydrate from the
// `init` payload on reconnect.

import type { PollOption, QuestionKind } from '@api/types'
import type { EnergizerBackendKind } from '../types/session'
import type { CaptionSegment } from './useCaptions'

export type ReactionDelta = {
  counts: Record<string, number>
  total: number
}

export const LIVE_PROTOCOL_VERSION = 1

export type LiveEnergizerState = {
  id: string
  kind: EnergizerBackendKind
  title: string
  status: 'active' | 'completed'
  prompt?: string
  options?: string[]
  correctIndex?: number
  startedAt?: number
  answers?: {
    voterId: string
    value: string
    correct: boolean
    speedMs: number
    rank: number
  }[]
  questions?: {
    prompt: string
    options: string[]
    correctIndex: number
  }[]
  currentIndex?: number
  submissions?: {
    voterId: string
    questionIndex: number
    value: string
    correct: boolean
  }[]
  scores?: {
    voterId: string
    score: number
    rank: number
  }[]
  leaderboard?: {
    voterId: string
    label: string
    score: number
    rank: number
    badges: {
      id: string
      kind: 'first_answer' | 'speedster' | 'perfect_trivia' | 'engaged'
      label: string
      awardedAt: number
    }[]
  }[]
  badges?: Record<
    string,
    {
      id: string
      kind: 'first_answer' | 'speedster' | 'perfect_trivia' | 'engaged'
      label: string
      awardedAt: number
    }[]
  >
  // Aggregate value→count tally (emoji_poll / word_cloud) — the only
  // cross-voter result data participants receive; raw answers are redacted
  // server-side to the viewer's own.
  optionCounts?: Record<string, number>
}

/** Wire-level option row — same shape as REST `PollOption`. */
export type LivePollOption = PollOption
export type LiveQuestion = {
  id: string
  kind: QuestionKind | string
  prompt: string
  options: LivePollOption[]
}

export type LiveSessionSummary = {
  id: string
  code: string
  title: string
  status: 'live' | 'closed'
  anonymity?: 'full' | 'partial' | 'none' | 'zero_knowledge'
}

export type LiveState = {
  connection: 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'failed'
  session: LiveSessionSummary | null
  question: LiveQuestion | null
  results: { counts: Record<string, number>; total: number }
  participants: number
  role: 'presenter' | 'voter' | null
  voterId: string | null
  error: string | null
  reconnectAttempts: number
  lastVote: { optionId: string } | null
  /**
   * Set when the server rejected the last vote (paused, closed, out of date,
   * rate limited…). `seq` increments per rejection so consumers can roll back
   * optimistic "voted" UI. `duplicate` is NOT a rejection here: the participant
   * genuinely has already voted.
   */
  voteRejection: { code: string; seq: number } | null
  paused: boolean
  allDone: boolean
  energizer: LiveEnergizerState | null
  questionIndex: number
  questionTotal: number
  /** Presenter-only aggregate mood (AI-SENTIMENT-01). */
  sentiment: { mood: 'positive' | 'neutral' | 'concerning'; sampleSize: number } | null
  /**
   * Additive capability list from `init.data.features[]` (ADR-0066 and prior
   * additive features). The XR launcher mounts only when `'xr'` is present
   * here — never as a gate, always an opt-in overlay.
   */
  features: string[]
}

/** Server vote-admission errors after which the vote did NOT count. */
const VOTE_REJECTION_CODES = new Set([
  'paused', 'question_closed', 'out_of_date', 'no_question', 'rate_limited', 'bad_option', 'cardinality_exceeded', 'energizing',
])

export type Action =
  | { kind: 'connecting' }
  | { kind: 'open' }
  | { kind: 'reconnecting'; attempt: number; message?: string }
  | { kind: 'closed' }
  | { kind: 'failed'; error: string }
  | {
      kind: 'init'
      session: LiveSessionSummary
      role: 'presenter' | 'voter'
      voterId: string
      question: LiveQuestion | null
      questionIndex: number
      questionTotal: number
      results: { counts: Record<string, number>; total: number }
      participants: number
      energizer?: LiveEnergizerState | null
      sentiment?: { mood: 'positive' | 'neutral' | 'concerning'; sampleSize: number } | null
      features?: string[]
      paused?: boolean
    }
  | { kind: 'sentiment'; mood: 'positive' | 'neutral' | 'concerning'; sampleSize: number }
  | { kind: 'question'; question: LiveQuestion; index: number; total: number }
  | { kind: 'results'; counts: Record<string, number>; total: number }
  | { kind: 'participants'; count: number }
  | { kind: 'session_closed'; counts: Record<string, number>; total: number }
  | { kind: 'error'; code: string; message: string }
  | { kind: 'vote_sent'; optionId: string }
  | { kind: 'session_paused' }
  | { kind: 'session_resumed' }
  | { kind: 'all_done' }
  | { kind: 'energizer_state'; energizer: LiveEnergizerState | null }

export const INITIAL: LiveState = {
  connection: 'idle',
  session: null,
  question: null,
  results: { counts: {}, total: 0 },
  participants: 0,
  role: null,
  voterId: null,
  error: null,
  reconnectAttempts: 0,
  lastVote: null,
  voteRejection: null,
  paused: false,
  allDone: false,
  energizer: null,
  questionIndex: 0,
  questionTotal: 0,
  sentiment: null,
  features: [],
}

export function reducer(state: LiveState, action: Action): LiveState {
  switch (action.kind) {
    case 'connecting':
      return { ...state, connection: 'connecting', error: null }
    case 'open':
      return { ...state, connection: 'open' }
    case 'reconnecting':
      return { ...state, connection: 'reconnecting', reconnectAttempts: action.attempt }
    case 'closed':
      return { ...state, connection: 'closed' }
    case 'failed':
      return { ...state, connection: 'failed', error: action.error }
    case 'init':
      return {
        ...state,
        session: action.session,
        role: action.role,
        voterId: action.voterId,
        question: action.question,
        questionIndex: action.questionIndex,
        questionTotal: action.questionTotal,
        results: action.results,
        participants: action.participants,
        energizer: action.energizer ?? null,
        sentiment: action.sentiment ?? null,
        features: action.features ?? [],
        reconnectAttempts: 0,
        error: null,
        // A presenter refresh / mid-pause join used to show voting as open.
        paused: action.paused ?? false,
      }
    case 'sentiment':
      return { ...state, sentiment: { mood: action.mood, sampleSize: action.sampleSize } }
    case 'question':
      // Reset results: the previous question's totals otherwise stayed on screen
      // (and drove the min-response gate) until the first new vote arrived.
      return { ...state, question: action.question, lastVote: null, allDone: false, questionIndex: action.index, questionTotal: action.total, sentiment: null, results: { counts: {}, total: 0 } }
    case 'results':
      return { ...state, results: { counts: action.counts, total: action.total } }
    case 'participants':
      return { ...state, participants: action.count }
    case 'session_closed':
      return {
        ...state,
        connection: 'closed',
        results: { counts: action.counts, total: action.total },
        session: state.session ? { ...state.session, status: 'closed' } : state.session,
      }
    case 'error':
      if (VOTE_REJECTION_CODES.has(action.code) && state.lastVote) {
        return {
          ...state,
          error: `${action.code}: ${action.message}`,
          lastVote: null,
          voteRejection: { code: action.code, seq: (state.voteRejection?.seq ?? 0) + 1 },
        }
      }
      return { ...state, error: `${action.code}: ${action.message}` }
    case 'vote_sent':
      return { ...state, lastVote: { optionId: action.optionId } }
    case 'session_paused':
      return { ...state, paused: true }
    case 'session_resumed':
      return { ...state, paused: false }
    case 'all_done':
      return { ...state, allDone: true }
    case 'energizer_state':
      return { ...state, energizer: action.energizer }
  }
}

export type Options = {
  fingerprint?: string
  presenterToken?: string
  /**
   * Request presenter role via cookie when no bearer subprotocol is available.
   * Join / display voters must leave this unset so a host cookie cannot inflate
   * (or zero-out) the connected-voter count (#1072).
   */
  asPresenter?: boolean
  enabled?: boolean
  /** Called whenever a caption_segment ServerMessage arrives. */
  onCaptionSegment?: (seg: CaptionSegment) => void
  /** Called whenever a reaction_delta ServerMessage arrives. */
  onReactionDelta?: (delta: ReactionDelta) => void
  /**
   * Called whenever an `xr_avatar_sync` ServerMessage arrives (ADR-0066). Only
   * ever fires when the DO has the XR feature enabled for this session — the
   * XR overlay is the sole consumer, kept out of core LiveState so the XR
   * module can stay lazy-loaded and not bloat the critical bundle's state shape.
   */
  onXrAvatarSync?: (sync: XrAvatarSync) => void
}

/** Wire shape of the XR avatar batch (ADR-0066) — ephemeral id + pose only, no PII. */
export type XrAvatarSync = {
  avatars: Array<{ a: string; p: [number, number, number]; q: [number, number, number, number] }>
  rev: number
}

