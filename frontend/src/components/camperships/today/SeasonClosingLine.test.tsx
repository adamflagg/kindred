import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import type { ApiAidSeasonClosing } from '../../../types/api-types'
import { SeasonClosingLine } from './SeasonClosingLine'

const wrap = (closing: ApiAidSeasonClosing) =>
  render(
    <MemoryRouter>
      <SeasonClosingLine closing={closing} />
    </MemoryRouter>
  )

const BOTH: ApiAidSeasonClosing = {
  year: 2026,
  closes_on: '2027-10-15',
  rows: 7,
  not_reconciled: 5,
  to_reverse: 2,
}

// Decide walk #50 (PA-3319-4; owner 12-08): the mock at docs/plans/2026-12-09-mocks/close-warning/.
describe('SeasonClosingLine', () => {
  it('says which season closes when, and how many money rows are still not reconciled', () => {
    wrap(BOTH)
    const line = screen.getByTestId('season-closing')
    expect(line).toHaveTextContent(
      '2026 closes Oct 15: 7 money rows still not reconciled · 5 Not reconciled › · 2 To reverse ›'
    )
    expect(line).toHaveAttribute(
      'title',
      "2026 closes on Oct 15, 2027. After that its requests are history and can't change. Nothing is deleted: the rows stay in 2026."
    )
  })

  it("opens each view in the closing season's Requests", () => {
    wrap(BOTH)
    expect(screen.getByRole('link', { name: '5 Not reconciled ›' })).toHaveAttribute(
      'href',
      '/aid/requests?view=not-reconciled&year=2026'
    )
    expect(screen.getByRole('link', { name: '2 To reverse ›' })).toHaveAttribute(
      'href',
      '/aid/requests?view=to-reverse&year=2026'
    )
  })

  it('reads one row in the singular and leaves out a view with nothing in it', () => {
    wrap({ ...BOTH, rows: 1, not_reconciled: 1, to_reverse: 0 })
    expect(screen.getByTestId('season-closing')).toHaveTextContent(
      '2026 closes Oct 15: 1 money row still not reconciled · 1 Not reconciled ›'
    )
    expect(screen.queryByRole('link', { name: /To reverse/ })).toBeNull()
  })
})
