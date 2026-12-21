/**
 * Requirement: issue #1059 — Launchpad title field must show the real session
 * title (not the label masquerading as a value) and use a distinct placeholder.
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import SessionTitleField from '../../src/components/SessionTitleField'

vi.mock('../../src/api/client', () => ({
  api: vi.fn(),
}))

describe('SessionTitleField', () => {
  it('shows the real title value, not the label, when title is set', () => {
    render(
      <SessionTitleField
        sessionId="s1"
        title="QA Ronde 2"
        editable
        label="Session title"
        placeholder="Enter a title for this session"
      />,
    )
    const input = screen.getByLabelText('Session title') as HTMLInputElement
    expect(input.value).toBe('QA Ronde 2')
    expect(input.placeholder).toBe('Enter a title for this session')
    // Visible "Session title" label must stay screen-reader-only (#1068).
    const label = document.querySelector('label.sr-only')
    expect(label?.textContent).toBe('Session title')
    expect(label?.classList.contains('sr-only')).toBe(true)
  })

  it('keeps an empty value with placeholder when title is blank', () => {
    render(
      <SessionTitleField
        sessionId="s2"
        title=""
        editable
        label="Session title"
        placeholder="Enter a title for this session"
      />,
    )
    const input = screen.getByLabelText('Session title') as HTMLInputElement
    expect(input.value).toBe('')
    expect(input.placeholder).toBe('Enter a title for this session')
  })

  it('renders the title as an h1 when not editable', () => {
    render(
      <SessionTitleField
        sessionId="s3"
        title="QA Ronde 2"
        editable={false}
      />,
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('QA Ronde 2')
  })
})
