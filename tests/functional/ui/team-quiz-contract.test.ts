import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('Sprint 28 Team Quiz contract', () => {
  it('keeps Team Quiz on the v1 LIVE energizer WebSocket path', () => {
    const realtime =
      readFileSync('functions/api/realtime.ts', 'utf8') +
      readFileSync('functions/api/realtime-types.ts', 'utf8') +
      readFileSync('functions/api/realtime-messages.ts', 'utf8')
    // TD-01 extracted the energizer/score logic out of SessionRoom.ts into
    // dedicated handler modules; the contract is the combined DO surface.
    const room =
      readFileSync('functions/api/SessionRoom.ts', 'utf8') +
      readFileSync('functions/api/lib/session-room-energizer-handler.ts', 'utf8') +
      readFileSync('functions/api/lib/session-room-energizer.ts', 'utf8')
    const hook =
      readFileSync('src/hooks/useLiveSession.ts', 'utf8') +
      readFileSync('src/hooks/useLiveSessionState.ts', 'utf8')
    const present =
      readFileSync('src/pages/Present.tsx', 'utf8') +
      readFileSync('src/pages/present/PresentInner.tsx', 'utf8')
    const join = readFileSync('src/pages/JoinPage.tsx', 'utf8')

    expect(realtime).toContain("type: 'energizer_advance'")
    expect(room).toContain('handleTeamQuizAnswer')
    expect(room).toContain('rankTeamQuizScores')
    expect(hook).toContain('sendEnergizerAdvance')
    // Core-audit P-2: the unreachable Present.tsx launch stub (which hardcoded
    // correctIndex: 0) was removed; the v1 activation surface lives in the hook
    // until the presenter launch UI ships. The presenter canvas still renders
    // live quiz state (leaderboard).
    expect(hook).toContain('sendEnergizerActivate')
    expect(present).toContain('state.energizer')
    expect(join).toContain('LiveTeamQuizPanel')
  })

  it('documents the Sprint 28 shipped scope', () => {
    const sprint28 = readFileSync('knowledge-base/product/planning/sprints/SPRINT28_IMPLEMENTATION_SPEC.md', 'utf8')

    expect(sprint28).toContain('Team Quiz LIVE loop')
    expect(sprint28).toContain('multi-question LIVE energizer loop')
  })
})
