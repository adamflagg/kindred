import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { gridRow, roundOut, ROW_AVERY, ROW_EMMA } from './gridFixtures'
import { RequestsGrid } from './RequestsGrid'
import { filterRows, NO_FILTERS, requestView } from './views'
import { aidTinyNamer } from '../sessions/sessionShort'

const view = requestView('all')
const links = {
  href: () => '/aid/households/1000001',
  open: vi.fn(),
  toPlace: () => '/aid/money/to-place',
}

function renderGrid(rows: Array<ReturnType<typeof gridRow>>, shown = view) {
  render(
    <MemoryRouter>
      <RequestsGrid
        sessionOf={aidTinyNamer([], 2027)}
        rows={filterRows(rows, shown.key, NO_FILTERS)}
        view={shown}
        showIds={false}
        tickedSeason
        today="2027-04-01"
        csvFilename="camperships-requests-all-2027.csv"
        highlighted={null}
        onHighlight={() => undefined}
        links={links}
      />
    </MemoryRouter>
  )
}

const roundCell = (camper: string, header: string) => {
  const heads = within(screen.getAllByRole('row')[0] as HTMLElement).getAllByRole('columnheader')
  const at = heads.findIndex((th) => th.textContent.startsWith(header))
  const row = screen.getByText(camper).closest('tr') as HTMLElement
  return within(row).getAllByRole('cell')[at] as HTMLElement
}

const r1Cell = (camper: string) => roundCell(camper, 'R1')

describe('Round 1 with the camp match', () => {
  it('Round 1 shows the match part under the fund’s name', () => {
    renderGrid([
      gridRow({
        camper_name: 'Avery Testcamper',
        total_decided: 800,
        rounds: [
          roundOut(1, 'needs_offer', {
            decided: 800,
            match: 500,
            match_fund_name: 'Riverbend Match',
          }),
        ],
      }),
      gridRow({
        request_id: 'reqblake0000002',
        camper_name: 'Blake Testcamper',
        household_cm_id: 1000033,
        person_cm_id: 1000034,
        total_decided: 300,
        rounds: [roundOut(1, 'needs_offer', { decided: 300 })],
      }),
    ])
    const cell = r1Cell('Avery Testcamper')
    expect(cell).toHaveTextContent('$800')
    // The R1 column is narrow: the grid says "match" and keeps the fund's name in the title (the card names it).
    expect(within(cell).getByText('incl. match $500')).toHaveAttribute('title', 'Riverbend Match')
    expect(within(r1Cell('Blake Testcamper')).queryByText(/incl\./)).toBeNull()
  })

  it('wraps the match part, so its amount is never cut off', () => {
    renderGrid([
      gridRow({
        camper_name: 'Avery Testcamper',
        rounds: [roundOut(1, 'needs_offer', { decided: 1500, match: 1250 })],
      }),
    ])
    expect(within(r1Cell('Avery Testcamper')).getByText('incl. match $1,250')).toHaveClass(
      'whitespace-normal'
    )
  })

  it('keeps the match part once a late match is ticked Posted, and drops it while it waits', () => {
    const late = { amount: 500, fund_name: 'Riverbend Match' } as const
    renderGrid([
      gridRow({
        camper_name: 'Casey Testcamper',
        rounds: [
          roundOut(1, 'posted', {
            decided: 1300,
            posted: 1300,
            match: 500,
            match_fund_name: 'Riverbend Match',
            late_match: { ...late, status: 'posted' },
          }),
        ],
      }),
      gridRow({
        request_id: 'reqdana0000003',
        camper_name: 'Dana Testcamper',
        household_cm_id: 1000035,
        person_cm_id: 1000036,
        rounds: [
          roundOut(1, 'posted', {
            decided: 800,
            posted: 800,
            late_match: { ...late, status: 'needs_offer' },
          }),
        ],
      }),
    ])
    expect(within(r1Cell('Casey Testcamper')).getByText('incl. match $500')).toBeInTheDocument()
    expect(within(r1Cell('Dana Testcamper')).queryByText(/incl\./)).toBeNull()
  })
})

describe('a late match in Needs an offer', () => {
  it('has no blank Round, Decided or reason, under Round 1 with the other offers', () => {
    renderGrid([ROW_EMMA, ROW_AVERY], requestView('needs-offer'))
    const heads = within(screen.getAllByRole('row')[0] as HTMLElement).getAllByRole('columnheader')
    const row = screen.getByText('Avery Testcamper').closest('tr') as HTMLElement
    const cellOf = (header: string) =>
      within(row).getAllByRole('cell')[
        heads.findIndex((th) => th.textContent.startsWith(header))
      ] as HTMLElement
    expect(cellOf('Round')).toHaveTextContent('R1')
    expect(cellOf('Decided')).toHaveTextContent('$500')
    expect(cellOf('Needs attention')).toHaveTextContent('Late match')
    expect(screen.getByText('Round 1')).toBeInTheDocument()
    expect(screen.queryByText('Round ?')).toBeNull()
  })
})

describe('Round 3 waiting for approval', () => {
  it('wraps the pending amount, so it is never cut off', () => {
    renderGrid([
      gridRow({
        camper_name: 'Avery Testcamper',
        rounds: [
          roundOut(1, 'posted', { decided: 800, posted: 800 }),
          roundOut(3, 'pending_approval', { pending_approval: 1400 }),
        ],
      }),
    ])
    expect(within(roundCell('Avery Testcamper', 'R3')).getByText('pending $1,400')).toHaveClass(
      'whitespace-normal'
    )
  })
})
