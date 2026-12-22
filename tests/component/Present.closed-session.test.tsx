/**
 * Requirement: issue #1089 — opening /present on an already-closed session
 * must not loop in connecting/reconnecting, and must show closed-state UI
 * (disabled Close + results link) instead of pre-close copy.
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { LiveState } from '../../src/hooks/useLiveSession'

const apiMock = vi.fn()
const useLiveSessionMock = vi.fn()

vi.mock('../../src/api/client', () => ({
  api: (...args: unknown[]) => apiMock(...args),
  getAuthToken: () => 'test-token',
}))

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => ({
    status: 'authenticated',
    user: { id: 'user-1', email: 'host@example.com', plan: 'signal' },
  }),
}))

vi.mock('../../src/hooks/useQuotaUsage', () => ({
  useQuotaUsage: () => ({
    data: {
      quotas: { features_unlocked: { resultsExport: true } },
    },
    loading: false,
  }),
}))

vi.mock('../../src/hooks/useLiveSession', async () => {
  const actual = await vi.importActual<typeof import('../../src/hooks/useLiveSession')>(
    '../../src/hooks/useLiveSession',
  )
  return {
    ...actual,
    useLiveSession: (...args: unknown[]) => useLiveSessionMock(...args),
  }
})

vi.mock('../../src/i18n', () => ({
  useT: () => (key: string) => key,
  getCurrentLanguage: () => 'en',
}))

vi.mock('../../src/components/CopilotPanel', () => ({ CopilotPanel: () => null }))
vi.mock('../../src/components/CanvasThemeProvider', () => ({
  CanvasThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('../../src/hooks/useCanvasTheme', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/hooks/useCanvasTheme')>()
  return {
    ...actual,
    useCanvasTheme: () => ({ theme: 'default' as const, setTheme: () => {} }),
  }
})
vi.mock('../../src/components/CanvasThemePicker', () => ({
  CanvasThemePicker: () => null,
}))
vi.mock('../../src/components/AdaptiveVizResults', () => ({ AdaptiveVizResults: () => null }))
vi.mock('../../src/components/CaptionsOverlay', () => ({ CaptionsOverlay: () => null }))
vi.mock('../../src/components/ReactionsOverlay', () => ({
  ReactionsOverlay: () => null,
  useReactionsTicker: () => {},
}))
vi.mock('../../src/components/CaptionsLocalePicker', () => ({
  CaptionsLocalePicker: () => null,
  readPersistedCaptionLocale: () => 'en' as const,
}))
vi.mock('../../src/hooks/useCopyToClipboard', () => ({
  useCopyToClipboard: () => ({ copied: false, copy: vi.fn() }),
}))
vi.mock('react-qr-code', () => ({ default: () => null }))

import Present from '../../src/pages/Present'

const idleLiveState: LiveState = {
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

const CLOSED_ID = '01MAD72A2RG1SX7JJV7YE35X8X'

function renderPresent(sessionId = CLOSED_ID) {
  return render(
    <MemoryRouter initialEntries={[`/sessions/${sessionId}/present`]}>
      <Routes>
        <Route path="/sessions/:id/present" element={<Present />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('Present — already-closed session (#1089)', () => {
  beforeEach(() => {
    apiMock.mockReset()
    useLiveSessionMock.mockReset()
    useLiveSessionMock.mockReturnValue({
      state: idleLiveState,
      sendAdvance: vi.fn(),
      sendBack: vi.fn(),
      sendPause: vi.fn(),
      sendResume: vi.fn(),
      sendAddQuestion: vi.fn(),
      sendCaptionsStart: vi.fn(),
      sendCaptionsStop: vi.fn(),
      sendCaptionsSetLocale: vi.fn(),
    })
  })

  it('skips the live WebSocket and shows closed UI with a results link', async () => {
    apiMock.mockResolvedValue({
      ok: true,
      data: {
        session: {
          id: CLOSED_ID,
          owner_id: 'user-1',
          code: 'TEST12',
          title: 'Already closed',
          status: 'closed',
          created_at: Date.now(),
          started_at: Date.now() - 60_000,
          closed_at: Date.now(),
        },
        questions: [],
      },
    })

    renderPresent()

    await waitFor(() => {
      expect(screen.getByTestId('present-connection-status').textContent).toBe('ctrl.closed')
    })

    // useLiveSession must be called with enabled:false once bootstrap knows it's closed.
    await waitFor(() => {
      const enabledCalls = useLiveSessionMock.mock.calls.filter(
        (call) => (call[1] as { enabled?: boolean } | undefined)?.enabled === false,
      )
      expect(enabledCalls.length).toBeGreaterThan(0)
    })
    expect(
      useLiveSessionMock.mock.calls.some(
        (call) => (call[1] as { enabled?: boolean } | undefined)?.enabled === true,
      ),
    ).toBe(false)

    expect(screen.queryByText('resultsAvailableWhenClosed')).toBeNull()
    const resultsLink = screen.getByTestId('present-results-link')
    expect(resultsLink).toHaveAttribute('href', `/sessions/${CLOSED_ID}/results`)
    expect(resultsLink.textContent).toContain('resultsReady')
    expect(resultsLink.textContent).toContain('ctrl.viewResults')

    const closeBtn = screen.getByRole('button', { name: 'ctrl.closed' })
    expect(closeBtn).toBeDisabled()
    expect(screen.getByRole('button', { name: 'ctrl.viewResults' })).toBeTruthy()
  })

  it('treats archived sessions the same as closed', async () => {
    apiMock.mockResolvedValue({
      ok: true,
      data: {
        session: {
          id: CLOSED_ID,
          owner_id: 'user-1',
          code: 'ARCH01',
          title: 'Archived session',
          status: 'archived',
          created_at: Date.now(),
          started_at: null,
          closed_at: Date.now(),
        },
        questions: [],
      },
    })

    renderPresent()

    await waitFor(() => {
      expect(screen.getByTestId('present-connection-status').textContent).toBe('ctrl.closed')
    })
    expect(screen.getByTestId('present-results-link')).toBeTruthy()
  })
})
