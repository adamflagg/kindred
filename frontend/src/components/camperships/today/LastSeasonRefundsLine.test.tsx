import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import type { ApiAidLastSeasonRefunds } from '../../../types/api-types'
import { LastSeasonRefundsLine } from './LastSeasonRefundsLine'

const TWO: ApiAidLastSeasonRefunds = {
  year: 2027,
  refund_by: '2027-10-30',
  requests: 2,
  amount: 2500,
  overdue: false,
}

const wrap = (refunds: ApiAidLastSeasonRefunds) =>
  render(
    <MemoryRouter>
      <LastSeasonRefundsLine refunds={refunds} />
    </MemoryRouter>
  )

// The dashboard's season moves on Oct 15 and a full-cost partner's refund is due Oct 30 (owner ruling 2026-12-21).
describe('LastSeasonRefundsLine', () => {
  it("says what last season still owes and by when, and opens that season's Today", () => {
    wrap(TWO)
    expect(screen.getByTestId('last-season-refunds')).toHaveTextContent(
      '2027 refunds due Oct 30: $2,500 to refund on 2 requests · Open 2027 ›'
    )
    expect(screen.getByRole('link', { name: 'Open 2027 ›' })).toHaveAttribute(
      'href',
      '/aid/today?year=2027'
    )
  })

  it('says they are overdue once the day has passed, and reads one request in the singular', () => {
    wrap({ ...TWO, requests: 1, amount: 1500, overdue: true })
    expect(screen.getByTestId('last-season-refunds')).toHaveTextContent(
      '2027 refunds overdue since Oct 30: $1,500 to refund on 1 request · Open 2027 ›'
    )
  })
})
