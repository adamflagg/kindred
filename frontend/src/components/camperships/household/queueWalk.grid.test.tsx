/** The walk against the grid itself: `]` goes to the family on the grid's next row, however it is sorted or grouped. */
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import type { ApiAidGridRow } from '../../../types/api-types'
import { GRID_ROWS, ROW_EMMA, ROW_LIAM, ROW_OLIVIA, ROW_RILEY } from '../requests/gridFixtures'
import { RequestsGrid } from '../requests/RequestsGrid'
import { lensRows, resolveStrip, shownView } from '../requests/strip'
import { filterRows, NO_FILTERS } from '../requests/views'
import { gridFiltersFrom, walkStops } from './queueWalk'
import { aidTinyNamer } from '../sessions/sessionShort'

const TODAY = '2027-04-01'

/** The families as the grid lists them and as the walk steps through them, for one Requests URL. */
function orders(search: string, all: readonly ApiAidGridRow[]) {
  const params = new URLSearchParams(search)
  const strip = resolveStrip(params.get('view'), params.get('lens'))
  const view = shownView(strip.lens, strip.stage)
  const rows = lensRows(all, strip.lens)
  const { container } = render(
    <MemoryRouter initialEntries={[`/aid/requests?${search}`]}>
      <RequestsGrid
        sessionOf={aidTinyNamer([], 2027)}
        rows={filterRows(rows, view.key, NO_FILTERS)}
        view={view}
        showIds={false}
        tickedSeason
        today={TODAY}
        csvFilename="requests.csv"
        highlighted={null}
        onHighlight={() => undefined}
        links={{
          href: (row) => `/aid/households/${String(row.household_cm_id)}`,
          open: () => undefined,
          toPlace: () => '/aid/money/to-place',
        }}
      />
    </MemoryRouter>
  )
  const listed = [...container.querySelectorAll('a[href^="/aid/households/"]')].map((a) =>
    Number(a.getAttribute('href')?.split('/').at(-1))
  )
  const walk = walkStops(rows, view, TODAY, NO_FILTERS, gridFiltersFrom(params).order)
  return { grid: [...new Set(listed)], walk: walk.map((stop) => stop.householdCmId) }
}

/** Four families with an appeal, listed by family name, whose stages run in another order. */
const APPEALS: readonly ApiAidGridRow[] = [
  { ...ROW_RILEY, family_name: 'The Abernathy Family' },
  ROW_OLIVIA,
  { ...ROW_LIAM, family_name: 'The Delacroix Family' },
  ROW_EMMA,
].map((row) => ({ ...row, queues: [...new Set([...(row.queues ?? []), 'appeals' as const])] }))

/** First names in one order, last names in the reverse one. */
const REQUESTERS: readonly ApiAidGridRow[] = [
  { ...ROW_EMMA, requested_by: 'Bianca Quesada' },
  { ...ROW_LIAM, requested_by: 'Cedric Lomax' },
  { ...ROW_OLIVIA, requested_by: 'Marcus Adeyemi' },
]

describe("the walk's order is the grid's", () => {
  it('on All, grouped by reason: the stages in their fixed order', () => {
    const { grid, walk } = orders('group=reason', GRID_ROWS)
    expect(grid).toEqual([1000001, 1000005, 1000007, 1000003])
    expect(walk).toEqual(grid)
  })

  it('under the Appeals lens, which opens by reason', () => {
    const { grid, walk } = orders('lens=appeals', APPEALS)
    expect(grid).toHaveLength(4)
    expect(grid).not.toEqual(APPEALS.map((row) => row.household_cm_id))
    expect(walk).toEqual(grid)
  })

  it('sorted by Requested by: last name first', () => {
    const { grid, walk } = orders('sort=requestedBy:asc', REQUESTERS)
    expect(grid).toEqual([1000005, 1000003, 1000001])
    expect(walk).toEqual(grid)
  })

  it('on To reverse, sorted by Needs attention: the text the grid shows', () => {
    // Cancelled on is a column here, so the cell leaves the date out and the amounts decide: $900 before $1,500
    // is text order's "$1,500" first. With the date in front, June 2 would come before May 9.
    const later = ROW_RILEY.cancellation!
    const rows = [
      {
        ...ROW_RILEY,
        cancellation: { ...later, on: '2027-05-09' },
        confirmation: { ...ROW_RILEY.confirmation!, in_campminder: 1500 },
      },
      {
        ...ROW_RILEY,
        request_id: 'reqliam00000002',
        household_cm_id: 1000003,
        family_name: 'The Garcia Family',
        confirmation: { ...ROW_RILEY.confirmation!, in_campminder: 900 },
      },
    ]
    const { grid, walk } = orders('view=to-reverse&sort=attention:asc&group=flat', rows)
    expect(grid).toEqual([1000007, 1000003])
    expect(walk).toEqual(grid)
  })
})
