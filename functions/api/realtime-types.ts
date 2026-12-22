// Wire format for the SessionRoom WebSocket protocol. The SPEC_REALTIME.md
import { getFlag } from './lib/flags'
// taxonomy is the north star; v1 ships the subset below (enough for S1–S5
// acceptance). Extra types get added alongside new client features, never
// ahead of them.
//
// All messages are JSON text frames: { v, type, data, timestamp } where

// `timestamp` is the sender's epoch-ms clock (for latency tracing only —
// never trusted for ordering).


export const LIVE_PROTOCOL_VERSION = 1
export const LIVE_PROTOCOL_VERSION_V2 = 2
export const LIVE_PROTOCOL_VERSION_V3 = 3
export type LiveProtocolVersion = 1 | 2 | 3

export const SUPPORTED_LIVE_PROTOCOL_VERSIONS: LiveProtocolVersion[] = [1, 2, 3]

export function defaultLiveProtocolVersion(env: {
  REALTIME_V2_DEFAULT?: string
  REALTIME_V2_ENABLED?: string
  REALTIME_V3_ENABLED?: string
}): LiveProtocolVersion {
  if (getFlag(env, 'REALTIME_V2_DEFAULT') && env.REALTIME_V2_ENABLED !== 'false') return 2
  return 1
}

export function isLiveProtocolSupported(
  version: number | undefined,
  env: { REALTIME_V2_ENABLED?: string; REALTIME_V2_DEFAULT?: string; REALTIME_V3_ENABLED?: string },
): boolean {
  const v = version ?? defaultLiveProtocolVersion(env)
  if (v === 1) return true
  if (v === 2) return getFlag(env, 'REALTIME_V2_ENABLED') || getFlag(env, 'REALTIME_V2_DEFAULT')
  if (v === 3) return getFlag(env, 'REALTIME_V3_ENABLED')
  return false
}

export function liveProtocolFeatures(version: LiveProtocolVersion): string[] {
  if (version === 2) return ['delta_results', 'participants_delta']
  if (version === 3) return ['delta_results', 'participants_delta', 'results_delta']
  return []
}

// TOWNHALL (ADR-0044). Townhall messages are an additive family on v1, gated by an
// env flag rather than a protocol version bump. The DO appends this string to the
// `init.features` array when the flag is on and the session is in townhall mode, so
// clients capability-detect the same way they do for `delta_results`.
export const TOWNHALL_FEATURE = 'townhall_board'
export const IDEATE_FEATURE = 'ideate_board'
export const REACTIONS_FEATURE = 'reactions_channel'
// XR (ADR-0066). Additive on protocol v3, NO version bump (captions/townhall
// precedent). The DO appends this string to `init.features` when BETA_XR_ENABLED
// is on AND the session is not zero_knowledge, so the launcher capability-detects
// the same way it does for `delta_results`. ZK sessions never advertise it.
export const XR_FEATURE = 'xr'

export function townhallEnabled(env: { REALTIME_TOWNHALL_ENABLED?: string }): boolean {
  return getFlag(env, 'REALTIME_TOWNHALL_ENABLED')
}

export type VersionedClientEnvelope = {
  v?: LiveProtocolVersion
  type?: string
  data?: unknown
  timestamp?: number
}

export type LiveEnergizerKind =
  | 'quick_finger'
  | 'team_quiz'
  | 'emoji_poll'
  | 'word_cloud'
  | 'bracket'
  | 'battle_royale'
export type LiveEnergizerAnswer = {
  voterId: string
  value: string
  correct: boolean
  speedMs: number
  rank: number
}
export type LiveTeamQuizQuestion = {
  prompt: string
  options: string[]
  correctIndex: number
}
export type LiveTeamQuizSubmission = {
  voterId: string
  questionIndex: number
  value: string
  correct: boolean
}
export type LiveTeamQuizScore = {
  voterId: string
  score: number
  rank: number
}
export type LiveBadgeKind = 'first_answer' | 'speedster' | 'perfect_trivia' | 'engaged'
export type LiveBadgeAward = {
  id: string
  kind: LiveBadgeKind
  label: string
  awardedAt: number
}
export type LiveLeaderboardEntry = {
  voterId: string
  label: string
  score: number
  rank: number
  badges: LiveBadgeAward[]
}
export type LiveEnergizerState = {
  id: string
  kind: LiveEnergizerKind
  title: string
  status: 'active' | 'completed'
  prompt?: string
  options?: string[]
  correctIndex?: number
  startedAt?: number
  answers?: LiveEnergizerAnswer[]
  questions?: LiveTeamQuizQuestion[]
  currentIndex?: number
  submissions?: LiveTeamQuizSubmission[]
  scores?: LiveTeamQuizScore[]
  leaderboard?: LiveLeaderboardEntry[]
  badges?: Record<string, LiveBadgeAward[]>
  // Aggregate value→count tally for emoji_poll / word_cloud. Carries no voter
  // identity or answer key, so viewer redaction passes it through untouched —
  // it is what participants render instead of other voters' raw answers.
  optionCounts?: Record<string, number>
}

