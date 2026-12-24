/**
 * Where a request came from, by its session (design-language §6: "Requests and the household card draw this one mark").
 * The guide's words: "A request can carry a mark beside its session".
 */
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ApiAidGridRow } from '../../../types/api-types'
import { INTAKE_WORDS, originTitle } from '../intake/intakeModel'
import { gridRow } from './gridFixtures'
import { RequestsGrid } from './RequestsGrid'
import { requestView } from './views'

const links = { href: () => '/aid/households/1000001', open: vi.fn() }

/** A request of Pilar Birdsong's (tests/fixtures/fictional_people.json). */
const aidRow = (over: Partial<ApiAidGridRow> = {}) =>
  gridRow({ camper_name: 'Pilar Birdsong', ...over })

function renderGrid(rows: ApiAidGridRow[]) {
  render(
    <MemoryRouter>
      <RequestsGrid
        rows={rows}
        view={requestView('all')}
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

const sessionCellOf = (camper: string) => {
  const heads = within(screen.getAllByRole('row')[0] as HTMLElement).getAllByRole('columnheader')
  const at = heads.findIndex((th) => th.textContent.startsWith('Session'))
  const row = screen.getByText(camper).closest('tr') as HTMLElement
  return within(row).getAllByRole('cell')[at] as HTMLElement
}

type CameFrom = NonNullable<ApiAidGridRow['came_from']>
const cameFrom = (over: Partial<CameFrom>): CameFrom => ({
  origin: 'added',
  added_by: 'quiana.voss@example.com',
  added_at: '2027-01-22 18:00:00.000Z',
  added_reason: 'Called in before the form opened',
  reviewed: null,
  ...over,
})

describe('the origin mark on the Requests grid', () => {
  it.each([
    ['added', cameFrom({})],
    ['from registration · review', cameFrom({ origin: 'registration_ask', reviewed: false })],
    [
      'from registration',
      cameFrom({
        origin: 'registration_ask',
        reviewed: true,
        reviewed_by: 'quiana.voss@example.com',
        reviewed_at: '2027-02-02 18:00:00.000Z',
      }),
    ],
    ['match', cameFrom({ origin: 'match' })],
  ] as const)('draws "%s" with the session, its title saying who, when and why', (words, from) => {
    renderGrid([aidRow({ came_from: from })])
    const cell = sessionCellOf('Pilar Birdsong')
    const mark = within(cell).getByText(words)
    // The household card's own title helper, staff named from their sign-in and the day at camp.
    expect(mark).toHaveAttribute('title', originTitle(from, INTAKE_WORDS))
    // The session's own name stays, whole: the mark never takes its place.
    expect(cell).toHaveTextContent(/^S2/)
  })

  it('names staff, never their sign-in', () => {
    renderGrid([aidRow({ came_from: cameFrom({}) })])
    expect(within(sessionCellOf('Pilar Birdsong')).getByText('added')).toHaveAttribute(
      'title',
      'Added by Quiana, Jan 22: “Called in before the form opened”'
    )
  })

  it('draws no mark on a request from the aid form', () => {
    renderGrid([
      aidRow({ came_from: null }),
      aidRow({ request_id: 'reqolder0000001', camper_name: 'Tariq Castellanos' }),
    ])
    expect(sessionCellOf('Pilar Birdsong').textContent).toBe('S2')
    expect(sessionCellOf('Tariq Castellanos').textContent).toBe('S2')
  })
})

describe('the Session column with a mark in it', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })
  // jsdom draws nothing: a cell's content is as wide as `px` a character here.
  const drawText = (px: number) =>
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.textContent.length * px
    })
  const sessionWidth = () => {
    const heads = within(screen.getAllByRole('row')[0] as HTMLElement).getAllByRole('columnheader')
    const at = heads.findIndex((th) => th.textContent.startsWith('Session'))
    return (screen.getByRole('table').querySelectorAll('col')[at] as HTMLElement).style.width
  }

  it('is wide enough for the widest mark whole, which is wider than a name may make it', () => {
    drawText(7)
    renderGrid([
      aidRow({ came_from: cameFrom({ origin: 'registration_ask', reviewed: false }) }),
      aidRow({ request_id: 'reqolder0000001', camper_name: 'Tariq Castellanos' }),
    ])
    // "S2from registration · review" is 28 characters: 196 + 18.
    expect(sessionWidth()).toBe('214px')
  })

  it('widens no further than the marks on the list need, however long another name is', () => {
    drawText(100)
    renderGrid([
      aidRow({ came_from: cameFrom({}) }),
      aidRow({ request_id: 'reqolder0000001', camper_name: 'Tariq Castellanos' }),
    ])
    expect(sessionWidth()).toBe('148px')
  })

  it('stays at its cap for a long name when no row has a mark', () => {
    drawText(100)
    renderGrid([aidRow()])
    expect(sessionWidth()).toBe('136px')
  })
})
