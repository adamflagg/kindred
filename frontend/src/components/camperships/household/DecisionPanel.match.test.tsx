import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { gridRow, roundOut } from '../requests/gridFixtures'
import { DecisionPanel } from './DecisionPanel'
import { householdRequest } from './householdFixtures'
import { roundLines } from './householdModel'

function panel(rounds: Array<ReturnType<typeof roundOut>>) {
  const lines = roundLines(householdRequest(gridRow({ rounds })))
  render(<DecisionPanel lines={lines} total={800} />)
}

describe('the decision panel with the camp match', () => {
  it('Round 1 shows the match part under the fund’s name', () => {
    panel([
      roundOut(1, 'needs_offer', { decided: 800, match: 500, match_fund_name: 'Riverbend Match' }),
    ])
    const row = screen.getByText('Round 1').closest('tr') as HTMLElement
    expect(within(row).getByText('incl. Riverbend Match $500')).toBeInTheDocument()
  })

  it('says only "match" when the fund has no name to show', () => {
    panel([roundOut(1, 'needs_offer', { decided: 800, match: 500 })])
    expect(screen.getByText('incl. match $500')).toBeInTheDocument()
  })

  it('draws no match line when there is none', () => {
    panel([roundOut(1, 'needs_offer', { decided: 800 })])
    expect(screen.queryByText(/incl\./)).toBeNull()
  })
})
