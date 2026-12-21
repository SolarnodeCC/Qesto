/**
 * Requirement: issues #1059 / #1068 / #1074 — Launchpad title field must show
 * the real session title as heading text (not the label masquerading as a
 * value) and use a distinct placeholder.
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SessionTitleField from '../../src/components/SessionTitleField'

vi.mock('../../src/api/client', () => ({
  api: vi.fn(),
}))

describe('SessionTitleField', () => {
  it('renders the real session title as an h1, not the field label (#1074)', () => {
    render(
      <SessionTitleField
        sessionId="s1"
        title="QA Ronde 3"
        editable
        label="Session title"
        placeholder="Enter a title for this session"
      />,
    )
    const heading = screen.getByRole('heading', { level: 1 })
    expect(heading).toHaveTextContent('QA Ronde 3')
    // Visible "Session title" label must not appear as the page heading.
    expect(heading).not.toHaveTextContent('Session title')
    expect(screen.queryByDisplayValue('QA Ronde 3')).toBeNull()
  })

  it('opens the editor on click and keeps an h1 with the title while editing', async () => {
    const user = userEvent.setup()
    render(
      <SessionTitleField
        sessionId="s1"
        title="QA Ronde 3"
        editable
        label="Session title"
        placeholder="Enter a title for this session"
      />,
    )
    await user.click(screen.getByRole('heading', { level: 1 }))
    const input = screen.getByLabelText('Session title') as HTMLInputElement
    expect(input.value).toBe('QA Ronde 3')
    expect(input.placeholder).toBe('Enter a title for this session')
    // While editing, an h1 still exposes the title as page text (#1074).
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('QA Ronde 3')
    const label = document.querySelector('label.sr-only')
    expect(label?.textContent).toBe('Session title')
    expect(label?.classList.contains('sr-only')).toBe(true)
  })

  it('starts in edit mode with an empty value and distinct placeholder', () => {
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
