import type {
  PollOption,
  QuestionKind,
  VotePolicy,
  SessionMode,
  Anonymity,
  TownhallModeration,
  TownhallItemStatus,
} from './types'
import type { LiveEnergizerState, LiveProtocolVersion } from './realtime-types'
// ── TOWNHALL board (ADR-0044) ────────────────────────────────────────────────
// Moderator actions on a single board item. `spotlight`/`clear_spotlight` move an
// O(1) pointer; `group` requires a `groupParentId`.
export type TownhallModerateAction =
  | 'approve'
  | 'dismiss'
  | 'restore'
  | 'answer'
  | 'spotlight'
  | 'clear_spotlight'
  | 'group'
  | 'ungroup'
// Server-internal item (full record kept in DO storage; includes authorHash).
export type TownhallItem = {
  id: string
  body: string
  displayName: string | null
  authorHash: string
  status: TownhallItemStatus
  upvotes: number
  groupParent: string | null
  createdAt: number
  rev: number
}
// Audience/console-facing projection — never carries authorHash.
export type TownhallBoardItem = {
  id: string
  body: string
  displayName: string | null
  upvotes: number
  status: Exclude<TownhallItemStatus, 'grouped'>
  isSpotlit: boolean
  groupedCount: number
  createdAt: number
}
export type TownhallMeta = {
  moderation: TownhallModeration
  anonymity: Anonymity
  version: number
}
// ── Client → Server ─────────────────────────────────────────────────────────
export type ClientMessage =
  | { v?: LiveProtocolVersion; type: 'vote'; data: { questionId: string; optionId: string }; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'advance'; data: Record<string, never>; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'back'; data: Record<string, never>; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'request_state'; data: Record<string, never>; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'pause'; data: Record<string, never>; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'resume'; data: Record<string, never>; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'energizer_activate'; data: { energizer: LiveEnergizerState }; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'energizer_answer'; data: { energizerId: string; value: string }; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'energizer_advance'; data: { energizerId: string }; timestamp: number }
  // COPILOT-06 (ADR-0046). Presenter injects a copilot-drafted question into the live set.
  | {
      v?: LiveProtocolVersion
      type: 'add_question'
      data: { question: { kind: QuestionKind; prompt: string; options: { label: string }[] } }
      timestamp: number
    }
  // TOWNHALL (ADR-0044). submit/upvote open to voters; moderate requires presenter + session:moderate.
  | { v?: LiveProtocolVersion; type: 'townhall_submit'; data: { body: string; displayName?: string }; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'townhall_upvote'; data: { itemId: string }; timestamp: number }
  | {
      v?: LiveProtocolVersion
      type: 'townhall_moderate'
      data: { itemId: string; action: TownhallModerateAction; groupParentId?: string }
      timestamp: number
    }
  // RETRO (ADR-0048). 3-column board submit + dot-vote on actions.
  | {
      v?: LiveProtocolVersion
      type: 'retro_submit'
      data: { column: 'went_well' | 'didnt_go_well' | 'actions'; body: string }
      timestamp: number
    }
  | { v?: LiveProtocolVersion; type: 'retro_upvote'; data: { itemId: string }; timestamp: number }
  // IDEATE (ADR-0048). Idea submit + dot-vote.
  | { v?: LiveProtocolVersion; type: 'ideate_submit'; data: { body: string }; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'ideate_upvote'; data: { itemId: string }; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'ideate_reveal'; data: Record<string, never>; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'ideate_dismiss'; data: { itemId: string }; timestamp: number }
  | {
      v?: LiveProtocolVersion
      type: 'ideate_merge'
      data: { targetId: string; sourceId: string }
      timestamp: number
    }
  // ENTERPRISE-POLISH §1c — presenter approves or rejects a pending open response.
  | { v?: LiveProtocolVersion; type: 'approve_response'; data: { questionId: string; responseId: string }; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'reject_response'; data: { questionId: string; responseId: string }; timestamp: number }
  // DELIBERATE (ADR-0049, DELIBERATE-GA-01). A participant casts one verifiable
  // governance ballot over the live board. `choice` is the public tally bucket.
  | { v?: LiveProtocolVersion; type: 'deliberate_cast'; data: { choice: string }; timestamp: number }
  // CAPTIONS (ADR-0051). Additive on protocol v3, NO version bump. Presenter
  // toggles captions on/off (gated upstream on the liveCaptions entitlement);
  // participants pick the locale they want captions in (a free read-side pref
  // that drives the DO's distinct-active-locale MT fan-out set).
  | { v?: LiveProtocolVersion; type: 'captions_start'; data: { sourceLocale: string }; timestamp: number }
  | { v?: LiveProtocolVersion; type: 'captions_stop'; data: Record<string, never>; timestamp: number }
  | {
      v?: LiveProtocolVersion
      type: 'captions_set_locale'
      data: { locale: 'en' | 'nl' | 'es' | 'de' | 'fr' | 'off' }
      timestamp: number
    }
  // XR (ADR-0066). Additive on protocol v3, NO version bump. A participant's
  // per-frame avatar pose: quantized position (normalized -1..1 unit space) +
  // orientation quaternion (w-last). Position/orientation ONLY — no PII. Dropped
  // by the DO when BETA_XR_ENABLED is off or the session is zero_knowledge.
  | {
      v?: LiveProtocolVersion
      type: 'xr_avatar_sync'
      data: {
        // [x, y, z] quantized position in the shared scene's normalized unit space (-1..1).
        p: [number, number, number]
        // [x, y, z, w] quantized orientation quaternion, w-last.
        q: [number, number, number, number]
      }
      timestamp: number
    }
// ── Server → Client ─────────────────────────────────────────────────────────
export type LiveQuestion = {
  id: string
  kind: QuestionKind
  prompt: string
  options: PollOption[]
  /**
   * ENTERPRISE-POLISH §1c — response moderation for open questions.
   * When true, open-question responses are buffered in the DO and only
   * broadcast after the presenter approves them.
   */
  moderated?: boolean
}
export type LiveSessionSummary = {
  id: string
  code: string
  title: string
  status: 'energizing' | 'live' | 'closed'
  votePolicy: VotePolicy
  sessionMode: SessionMode
  anonymity?: Anonymity
}
export type ServerMessage =
  | {
      v?: LiveProtocolVersion
      type: 'init'
      data: {
        session: LiveSessionSummary
        role: 'presenter' | 'voter'
        voterId: string
        protocolVersion?: LiveProtocolVersion
        features?: string[]
        question: LiveQuestion | null
        questionIndex: number
        questionTotal: number
        results: { counts: Record<string, number>; total: number }
        participants: number
        energizer: LiveEnergizerState | null
        /** Unix ms when the current question auto-advances (fun mode only). */
        expiresAt: number | null
        /** True while the presenter has paused voting (restored on reconnect). */
        paused?: boolean
        /** Aggregate mood for open questions (presenter only, AI-SENTIMENT-01). */
        sentiment: { mood: 'positive' | 'neutral' | 'concerning'; sampleSize: number } | null
        /**
         * ENTERPRISE-POLISH s2a: set to true when a presenter reconnects to a
         * session they own. The frontend uses this to auto-route back to the run
         * screen without requiring manual navigation.
         */
        presenterReconnect?: boolean
      }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'question'
      /** `expiresAt`: fun-mode per-question deadline (epoch ms). */
      data: { question: LiveQuestion; index: number; total: number; expiresAt?: number }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'results'
      data: { counts: Record<string, number>; total: number }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'participants'
      data: { count: number }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'session_closed'
      data: { counts: Record<string, number>; total: number }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'question_timeout'
      data: { questionId: string }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'session_paused'
      data: Record<string, never>
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'session_resumed'
      data: Record<string, never>
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'all_done'
      data: Record<string, never>
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'energizer_state'
      data: { energizer: LiveEnergizerState | null }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'session_energizing_complete'
      data: Record<string, never>
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'sentiment_signal'
      data: { mood: 'positive' | 'neutral' | 'concerning'; sampleSize: number }
      timestamp: number
    }
  // TOWNHALL (ADR-0044). Full snapshot only on init/request_state; everything else is a
  // delta carrying the monotonic board revision `rev`. Audience sockets receive only
  // visible items (pre-mod: approved+; post-mod: all-but-dismissed).
  | {
      v?: LiveProtocolVersion
      type: 'townhall_state'
      data: { moderation: TownhallModeration; items: TownhallBoardItem[]; spotlightId: string | null; rev: number }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'townhall_question_added'
      data: { item: TownhallBoardItem; rev: number }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'townhall_question_updated'
      data: { item: TownhallBoardItem; rev: number }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'townhall_question_removed'
      data: { itemId: string; rev: number }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'townhall_spotlight_changed'
      data: {
        spotlightId: string | null
        rev: number
        /** Full item included so the frontend can render the now-answering card
         *  without a state lookup. Null when spotlight is cleared. */
        item: TownhallBoardItem | null
      }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'retro_state'
      data: {
        items: Array<{
          id: string
          column: 'went_well' | 'didnt_go_well' | 'actions'
          body: string
          upvotes: number
          createdAt: number
          carried?: boolean
        }>
        rev: number
        dotVoteLimit: number
        columns: Array<'went_well' | 'didnt_go_well' | 'actions'>
        /** Present for voter connections — reconnect sync for dot budget. */
        myUpvotes?: string[]
        dotsUsed?: number
      }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'retro_item_added'
      data: {
        item: {
          id: string
          column: 'went_well' | 'didnt_go_well' | 'actions'
          body: string
          upvotes: number
          createdAt: number
          carried?: boolean
        }
        rev: number
      }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'retro_item_updated'
      data: {
        item: {
          id: string
          column: 'went_well' | 'didnt_go_well' | 'actions'
          body: string
          upvotes: number
          createdAt: number
          carried?: boolean
        }
        rev: number
      }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'ideate_state'
      data: {
        ideas: Array<{
          id: string
          body: string
          upvotes: number
          clusterId: string | null
          status: 'active' | 'dismissed'
          createdAt: number
        }>
        clusters: Array<{ id: string; label: string; ideaIds: string[]; updatedAt: number }>
        rev: number
        dotVoteLimit: number
        rankingRevealed: boolean
        ranking: Array<{ rank: number; ideaId: string; body: string; upvotes: number }>
        /** Present for voter connections — reconnect sync for dot budget. */
        myUpvotes?: string[]
        dotsUsed?: number
      }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'ideate_idea_added'
      data: {
        idea: {
          id: string
          body: string
          upvotes: number
          clusterId: string | null
          status: 'active' | 'dismissed'
          createdAt: number
        }
        rev: number
      }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'ideate_idea_updated'
      data: {
        idea: {
          id: string
          body: string
          upvotes: number
          clusterId: string | null
          status: 'active' | 'dismissed'
          createdAt: number
        }
        rev: number
      }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'ideate_clusters_updated'
      data: {
        clusters: Array<{ id: string; label: string; ideaIds: string[]; updatedAt: number }>
        ideas: Array<{
          id: string
          body: string
          upvotes: number
          clusterId: string | null
          status: 'active' | 'dismissed'
          createdAt: number
        }>
        rev: number
      }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'ideate_ranking_revealed'
      data: {
        ranking: Array<{ rank: number; ideaId: string; body: string; upvotes: number }>
        rev: number
      }
      timestamp: number
    }
  // DELIBERATE (ADR-0049, DELIBERATE-GA-01). The aggregate tally is broadcast to
  // the WHOLE room and is anonymous-by-construction: per-choice counts + the
  // recomputed Merkle root, NEVER voter_hash / user id / per-ballot attribution.
  | {
      v?: LiveProtocolVersion
      type: 'deliberate_tally'
      data: { tally: Record<string, number>; voteCount: number; merkleRoot: string }
      timestamp: number
    }
  // Coercion-resistant receipt — sent to ONLY the casting client (the sole place
  // the voter's secret nonce is surfaced). Never broadcast.
  | {
      v?: LiveProtocolVersion
      type: 'deliberate_receipt'
      data: {
        receipt: {
          sessionId: string
          sessionFingerprint: string
          ballotNonce: string
          commitment: string
          choice: string
          leafIndex: number
          issuedAt: number
        }
      }
      timestamp: number
    }
  // CAPTIONS (ADR-0051). Additive on protocol v3, NO version bump. A partial
  // (isFinal:false) and its finalization (isFinal:true) share `id`; the overlay
  // replaces in place. `lang`/`text` are ALREADY in the recipient socket's chosen
  // locale (source or translated) — no per-recipient inference at delivery.
  | {
      v?: LiveProtocolVersion
      type: 'caption_segment'
      data: { id: string; ts: number; lang: string; text: string; isFinal: boolean }
      timestamp: number
    }
  // REACTIONS (ADR-0055). Aggregate-only delta; no per-voter fields.
  | {
      v?: LiveProtocolVersion
      type: 'reaction_delta'
      data: { counts: Record<string, number>; total: number }
      timestamp: number
    }
  // COPILOT-CHECKPOINT-01 (ADR-0056). Additive on protocol v3, NO version bump.
  // Broadcast ONLY after the facilitator explicitly approves an L2 plan step.
  // `summary` is a short aggregate string — never per-voter data.
  | {
      v?: LiveProtocolVersion
      type: 'copilot_checkpoint'
      data: { stepId: string; tool: string; summary: string }
      timestamp: number
    }
  // XR (ADR-0066). Additive on protocol v3, NO version bump. Merged avatar scene
  // fanned out on a fixed 10–15 Hz batch tick (townhall-style `rev` delta) — never
  // one broadcast per inbound frame. `a` is an ephemeral per-socket avatar id (NOT
  // voterId, NOT a name), stable for the socket lifetime only. Position/orientation
  // ONLY — no PII. Never emitted when the flag is off or the session is ZK.
  | {
      v?: LiveProtocolVersion
      type: 'xr_avatar_sync'
      data: {
        avatars: Array<{
          a: string // ephemeral per-socket avatar id (non-correlatable)
          p: [number, number, number] // position
          q: [number, number, number, number] // orientation
        }>
        rev: number // monotonic scene revision
      }
      timestamp: number
    }
  | {
      v?: LiveProtocolVersion
      type: 'error'
      data: { code: string; message: string }
      timestamp: number
    }
// Close codes (SPEC_REALTIME.md §WebSocket Protocol).
