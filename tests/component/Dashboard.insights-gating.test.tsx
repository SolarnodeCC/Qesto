/**
 * Requirement: issue #1075 — /dashboard must not call GET /insights on free
 * plan (or while auth/quota is still loading), and must not render
 * "Latest AI recap".
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const apiMock = vi.fn()
const useInsightsMock = vi.fn()

vi.mock('../../src/api/client', () => ({
  api: (...args: unknown[]) => apiMock(...args),
  getAuthToken: () => null,
}))

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => ({
    status: 'authenticated',
    user: { id: 'user-free', email: 'free@example.com', plan: 'free' },
  }),
}))

vi.mock('../../src/hooks/useSessions', () => ({
  useSessions: () => ({
    state: {
      status: 'ready',
      sessions: [
        {
          id: '01MAD3ZD3WRZA2EG6S1A22FKDX',
          owner_id: 'user-free',
          code: 'AAAAAA',
          title: 'Closed A',
          status: 'closed',
          created_at: Date.now() - 1000,
          started_at: null,
          closed_at: Date.now(),
        },
        {
          id: '01MAD1V7EF5V1GZ88Y4CK6XE9S',
          owner_id: 'user-free',
          code: 'BBBBBB',
          title: 'Closed B',
          status: 'closed',
          created_at: Date.now() - 2000,
          started_at: null,
          closed_at: Date.now(),
        },
      ],
    },
    refresh: vi.fn(),
  }),
}))

vi.mock('../../src/hooks/useQuotaUsage', () => ({
  useQuotaUsage: () => ({
    data: {
      user_id: 'user-free',
      plan: 'free',
      quotas: {
        max_sessions_per_month: 3,
        max_participants_per_session: 50,
        features_unlocked: {
          resultsExport: false,
          semanticSearch: false,
          insightsAI: false,
        },
      },
      usage: { sessions_this_month: 0, insights_generated: 0 },
    },
    loading: false,
  }),
}))

vi.mock('../../src/hooks/useInsights', () => ({
  useInsights: (...args: unknown[]) => useInsightsMock(...args),
}))

vi.mock('../../src/i18n', () => ({
  useT: () => (key: string, vars?: Record<string, string | number>) => {
    if (!vars) return key
    return Object.entries(vars).reduce(
      (s, [k, v]) => s.replace(`{{${k}}}`, String(v)),
      key,
    )
  },
  getCurrentLanguage: () => 'en',
}))

vi.mock('../../src/layouts/AppShellLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

vi.mock('../../src/components/FreeAccessBanner', () => ({ default: () => null }))
vi.mock('../../src/components/EmailVerificationBanner', () => ({ default: () => null }))
vi.mock('../../src/components/SessionWizard', () => ({ default: () => null }))
vi.mock('../../src/components/DuplicateSessionModal', () => ({ default: () => null }))
vi.mock('../../src/components/AINarrative', () => ({ default: () => null }))
vi.mock('../../src/components/CoachingCard', () => ({ CoachingCard: () => null }))
vi.mock('../../src/components/SimilarSessionsPanel', () => ({ SimilarSessionsPanel: () => null }))
vi.mock('../../src/components/insights/TeamInsightsPanel', () => ({ default: () => null }))
vi.mock('../../src/components/workspaces/WorkspacePanel', () => ({ WorkspacePanel: () => null }))

const Dashboard = (await import('../../src/pages/Dashboard')).default

beforeEach(() => {
  vi.clearAllMocks()
  useInsightsMock.mockReturnValue({
    themes: [],
    loading: false,
    planGated: false,
    analyzeSession: vi.fn(),
  })
  apiMock.mockResolvedValue({ ok: true, data: { templates: [], teams: [] } })
  // Dashboard section scroll-spy uses IntersectionObserver.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return []
      }
    },
  )
})

describe('Dashboard insights gating (#1075)', () => {
  it('does not enable useInsights and hides Latest AI recap on free plan', async () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Dashboard />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(useInsightsMock).toHaveBeenCalled()
    })

    // Second arg must be false — free plan never fetches GET /insights.
    for (const call of useInsightsMock.mock.calls) {
      expect(call[1]).toBe(false)
    }

    expect(screen.queryByText('Latest AI recap')).toBeNull()
    expect(screen.queryByText('No AI recap yet')).toBeNull()

    const insightsCalls = apiMock.mock.calls.filter(
      ([path]) => typeof path === 'string' && path.includes('/insights'),
    )
    expect(insightsCalls).toHaveLength(0)
  })
})
