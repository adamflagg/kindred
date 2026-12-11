import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { LastYearBar } from './LastYearBar'

afterEach(cleanup)

describe('LastYearBar (#3034)', () => {
  it('is a thin bar labelled "last year", one fill per round, widths in percent of the pool\'s year', () => {
    render(
      <LastYearBar
        poolKey="pool_a"
        split={[
          { round: 1, pct: 80, committed: 8000 },
          { round: 2, pct: 15, committed: 1500 },
          { round: 3, pct: 5, committed: 500 },
        ]}
      />
    )
    const bar = screen.getByTestId('last-year-split-pool_a')
    expect(bar.textContent).toContain('last year')
    const fills = [...bar.querySelectorAll('i')].map((i) => i.style.width)
    expect(fills).toEqual(['80%', '15%', '5%'])
    // Words on the face, not only in a tooltip.
    expect(bar.textContent).toContain('Round 1 80% · Round 2 15% · Round 3 5%')
  })

  it('never carries an amber or red state', () => {
    const { container } = render(
      <LastYearBar poolKey="pool_a" split={[{ round: 1, pct: 100, committed: 1 }]} />
    )
    expect(container.innerHTML).not.toMatch(/amber|red-/)
  })
})
