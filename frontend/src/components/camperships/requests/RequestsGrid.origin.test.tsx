/**
 * Where a request came from, by its session (design-language §6: "Requests and the household card draw this one mark").
 * The guide's words: "A request can carry a mark beside its session".
 */
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ApiAidGridRow } from '../../../types/api-types'
import type { SessionNamer } from '../../../utils/sessionName'
import { INTAKE_WORDS, originReason } from '../intake/intakeModel'
import { aidTinyNamer } from '../sessions/sessionShort'
import { gridRow } from './gridFixtures'
import { RequestsGrid } from './RequestsGrid'
import { requestView } from './views'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

const links = { href: () => '/aid/households/1000001', open: vi.fn() }

/** A request of Pilar Birdsong's (tests/fixtures/fictional_people.json). */
const aidRow = (over: Partial<ApiAidGridRow> = {}) =>
  gridRow({ camper_name: 'Pilar Birdsong', ...over })

function renderGrid(
  rows: ApiAidGridRow[],
  highlighted: string | null = null,
  sessionOf?: SessionNamer
) {
  render(
    <MemoryRouter>
      <RequestsGrid
        rows={rows}
        view={requestView('all')}
        showIds={false}
        tickedSeason
        today="2027-04-01"
        csvFilename="camperships-requests-all-2027.csv"
        highlighted={highlighted}
        onHighlight={() => undefined}
        links={links}
        sessionOf={sessionOf ?? aidTinyNamer([], 2027)}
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
  ...over,
})

describe('the origin mark on the Requests grid', () => {
  it.each([
    ['added', cameFrom({})],
    ['match', cameFrom({ origin: 'match' })],
  ] as const)('draws "%s" with the session, its title the reason in full', (words, from) => {
    renderGrid([aidRow({ came_from: from })])
    const cell = sessionCellOf('Pilar Birdsong')
    const mark = within(cell).getByText(words)
    // The household card's own sentence, staff named from their sign-in and the day at camp.
    expect(mark).toHaveAttribute('title', originReason(from, INTAKE_WORDS))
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

describe('the reason in the opened row', () => {
  const openedText = () => (document.querySelector('[data-detail-left]') as HTMLElement).textContent

  it.each([
    [cameFrom({}), 'Added by Quiana, Jan 22: “Called in before the form opened”'],
    [
      cameFrom({ origin: 'match' }),
      'Made Jan 22 for a match CampMinder posted. Change the match in CampMinder, not here.',
    ],
  ])('is one plain line, never only on hover', (from, words) => {
    const row = aidRow({ came_from: from })
    renderGrid([row], row.request_id)
    expect(openedText()).toContain(words)
  })

  it('is absent for a request from the aid form', () => {
    const row = aidRow({ came_from: null })
    renderGrid([row], row.request_id)
    expect(document.querySelector('[data-origin-reason]')).toBeNull()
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

  it.each([
    ['added', cameFrom({})],
    ['match', cameFrom({ origin: 'match' })],
  ] as const)('is no wider with "%s" on the list than a long name makes it', (_, from) => {
    drawText(100)
    renderGrid([
      aidRow({ came_from: from }),
      aidRow({ request_id: 'reqolder0000001', camper_name: 'Tariq Castellanos' }),
    ])
    expect(sessionWidth()).toBe('136px')
  })

  it('wraps a long session name, never cutting it or the mark, which goes under it', () => {
    renderGrid([
      aidRow({
        came_from: cameFrom({}),
        session_name: 'A Session With A Very Long Name Of Its Own',
      }),
    ])
    const mark = within(sessionCellOf('Pilar Birdsong')).getByText('added')
    const name = mark.previousElementSibling as HTMLElement
    expect(name).toHaveClass('whitespace-normal')
    expect(name).not.toHaveClass('truncate')
    expect(mark).toHaveClass('flex-none')
    // The line is as wide as its words up to the column's own cap (136 less its 18px), whatever the column is now.
    expect(mark.parentElement).toHaveClass('w-max', 'flex-wrap')
    expect(mark.parentElement).toHaveStyle({ maxWidth: '118px' })
  })

  it('stays at its cap for a long name when no row has a mark', () => {
    drawText(100)
    renderGrid([aidRow()])
    expect(sessionWidth()).toBe('136px')
  })

  it('wraps a long name with no mark: two retreats nobody named both show theirs whole', () => {
    const names = ['Teen Autumn Retreat', 'Teen Autumn Retreat (October)'] as const
    renderGrid(
      [
        aidRow({ session_name: names[0], session_type: 'teen' }),
        aidRow({
          request_id: 'reqolder0000001',
          camper_name: 'Tariq Castellanos',
          session_name: names[1],
          session_type: 'teen',
        }),
      ],
      null,
      aidTinyNamer(
        names.map((name) => ({ name, session_type: 'teen' })),
        2027
      )
    )
    for (const [camper, name] of [
      ['Pilar Birdsong', names[0]],
      ['Tariq Castellanos', names[1]],
    ] as const) {
      const line = within(sessionCellOf(camper)).getByText(name)
      expect(line).toHaveClass('whitespace-normal', 'w-max')
      expect(line).not.toHaveClass('truncate')
      // As wide as its words up to the cap, or a wrapped name would never widen the column past its least width.
      expect(line).toHaveStyle({ maxWidth: '118px' })
    }
  })
})
