// @vitest-environment jsdom
/**
 * Requirement: CANVAS-ADAPTIVE-VIZ-01 — word_cloud / open answers render on the
 * presenter + display canvas. Issue #1076 — live Presenter percent for 1/1
 * must show 100%, never a CountUp mid-tween of 99%.
 */
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AdaptiveVizResults } from '../../src/components/AdaptiveVizResults'

describe('AdaptiveVizResults — text question kinds', () => {
  it('renders word-cloud answers from text-keyed counts when options are empty', () => {
    render(
      <AdaptiveVizResults options={[]} total={5} questionKind="word_cloud" textCounts={{ focus: 3, clarity: 2 }} />,
    )
    expect(screen.getByLabelText('Word cloud results')).toBeTruthy()
    expect(screen.getByText('focus')).toBeTruthy()
    expect(screen.getByText('clarity')).toBeTruthy()
  })

  it('renders open-text answers the same way', () => {
    render(<AdaptiveVizResults options={[]} total={1} questionKind="open" textCounts={{ 'more breaks': 1 }} />)
    expect(screen.getByText('more breaks')).toBeTruthy()
  })

  it('still shows the waiting state for a poll with no options', () => {
    render(<AdaptiveVizResults options={[]} total={0} questionKind="poll" />)
    expect(screen.queryByLabelText('Word cloud results')).toBeNull()
  })
})

describe('AdaptiveVizResults — live vote percent (#1076)', () => {
  it('shows 100% for a single unanimous vote on a binary poll (not 99%)', () => {
    // Snap CountUp immediately so we assert the settled percent label, not a
    // mid-tween count — the percent itself is no longer tweened.
    window.matchMedia = ((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia

    const { rerender } = render(
      <AdaptiveVizResults
        options={[
          { id: 'ja', label: 'Ja', count: 0 },
          { id: 'nee', label: 'Nee', count: 0 },
        ]}
        total={0}
        questionKind="consent"
      />,
    )

    rerender(
      <AdaptiveVizResults
        options={[
          { id: 'ja', label: 'Ja', count: 1 },
          { id: 'nee', label: 'Nee', count: 0 },
        ]}
        total={1}
        questionKind="consent"
      />,
    )

    // Visible label uses the final integer share — never a CountUp 99 mid-frame.
    expect(screen.getByLabelText(/Ja: 1 \(100% of votes\)/i)).toHaveTextContent('1 (100%)')
    expect(screen.queryByText(/99%/)).toBeNull()
  })
})
