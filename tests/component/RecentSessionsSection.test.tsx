/**
 * Requirement: issues #1070 / #1075 — free plan must not show "Latest AI recap".
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { RecentSessionsSection } from '../../src/pages/dashboard/RecentSessionsSection'

vi.mock('../../src/i18n', () => ({
  useT: () => (key: string) => key,
}))

const readyState = {
  status: 'ready' as const,
  sessions: [
    {
      id: '01MAD3ZD3WRZA2EG6S1A22FKDX',
      owner_id: 'u1',
      code: 'ABC123',
      title: 'Closed session',
      status: 'closed' as const,
      created_at: Date.now(),
      started_at: null,
      closed_at: Date.now(),
    },
  ],
}

describe('RecentSessionsSection AI recap gate (#1075)', () => {
  it('hides Latest AI recap when showAiRecap is false (free plan)', () => {
    render(
      <MemoryRouter>
        <RecentSessionsSection
          state={readyState}
          sessions={readyState.sessions}
          insightThemes={[]}
          insightsLoading={false}
          showAiRecap={false}
          setActiveSection={() => {}}
        />
      </MemoryRouter>,
    )
    expect(screen.queryByText('Latest AI recap')).toBeNull()
    expect(screen.queryByText('No AI recap yet')).toBeNull()
  })

  it('shows Latest AI recap empty state when showAiRecap is true', () => {
    render(
      <MemoryRouter>
        <RecentSessionsSection
          state={readyState}
          sessions={readyState.sessions}
          insightThemes={[]}
          insightsLoading={false}
          showAiRecap
          setActiveSection={() => {}}
        />
      </MemoryRouter>,
    )
    expect(screen.getByText('Latest AI recap')).toBeTruthy()
    expect(screen.getByText('No AI recap yet')).toBeTruthy()
  })
})
