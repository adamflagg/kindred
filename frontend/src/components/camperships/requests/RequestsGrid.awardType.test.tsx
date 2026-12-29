import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { gridRow } from './gridFixtures'
import { RequestsGrid } from './RequestsGrid'
import { filterRows, NO_FILTERS, requestView } from './views'
import { aidTinyNamer } from '../sessions/sessionShort'

const view = requestView('all')
const links = {
  href: () => '/aid/households/1000001',
  open: vi.fn(),
  toPlace: () => '/aid/money/to-place',
}

function renderGrid(rows: Array<ReturnType<typeof gridRow>>) {
  render(
    <MemoryRouter>
      <RequestsGrid
        sessionOf={aidTinyNamer([], 2027)}
        rows={filterRows(rows, view.key, NO_FILTERS)}
        view={view}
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

describe('a request marked with an award type, on the Requests row', () => {
  it('shows a short chip beside the camper’s name, derived from the type’s label', () => {
    renderGrid([
      gridRow({
        camper_name: 'Avery Testcamper',
        award_type: {
          key: 'full_cost_type',
          label: 'Full-cost type',
          kind: 'full_cost',
          extra_amount: 75,
        },
      }),
      gridRow({
        request_id: 'reqblake0000002',
        camper_name: 'Blake Testcamper',
        household_cm_id: 1000033,
        person_cm_id: 1000034,
      }),
    ])
    const chip = screen.getByTestId('award-type-row-chip')
    expect(chip).toHaveTextContent('FCT')
    expect(chip).toHaveAttribute('title', 'Full-cost type')
    expect(screen.getAllByTestId('award-type-row-chip')).toHaveLength(1)
    expect(screen.getByText('Avery Testcamper')).toBeInTheDocument()
  })
})
