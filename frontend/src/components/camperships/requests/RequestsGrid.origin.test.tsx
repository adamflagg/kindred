/**
 * Where a request came from, by its session (design-language §6: "Requests and the household card draw this one mark").
 * The guide's words: "A request can carry a mark beside its session".
 */
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ApiAidGridRow } from '../../../types/api-types'
import { INTAKE_WORDS, originReason } from '../intake/intakeModel'
import { gridRow } from './gridFixtures'
import { RequestsGrid } from './RequestsGrid'
import { requestView } from './views'

const links = { href: () => '/aid/households/1000001', open: vi.fn() }

/** A request of Pilar Birdsong's (tests/fixtures/fictional_people.json). */
const aidRow = (over: Partial<ApiAidGridRow> = {}) =>
  gridRow({ camper_name: 'Pilar Birdsong', ...over })

function renderGrid(rows: ApiAidGridRow[], highlighted: string | null = null) {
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

const fromRegistration = (over: Partial<CameFrom> = {}): CameFrom =>
  cameFrom({
    origin: 'registration_ask',
    reviewed: false,
    asked: 640,
    asked_on: '2026-10-01',
    form_elsewhere: true,
    ...over,
  })

describe('the origin mark on the Requests grid', () => {
  it.each([
    ['added', cameFrom({})],
    ['check', fromRegistration()],
    ['match', cameFrom({ origin: 'match' })],
  ] as const)('draws "%s" with the session, its title the reason in full', (words, from) => {
    renderGrid([aidRow({ came_from: from })])
    const cell = sessionCellOf('Pilar Birdsong')
    const mark = within(cell).getByText(words)
    // The household card's own sentence, staff named from their sign-in and the day at camp.
    expect(mark).toHaveAttribute('title', originReason(from, 'Session 2', INTAKE_WORDS))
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

  it.each([
    ['reviewed', { came_from: fromRegistration({ reviewed: true }) }],
    ['withdrawn', { came_from: fromRegistration(), request_status: 'withdrawn' }],
    ['in a closed season', { came_from: fromRegistration(), closed: true }],
  ] as const)('draws no mark on one from registration that is %s', (_, over) => {
    renderGrid([aidRow(over)])
    expect(sessionCellOf('Pilar Birdsong').textContent).toBe('S2')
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
    [
      fromRegistration(),
      'Made from the $640 typed when signing up for Session 2, Oct 1. The aid form names another session.',
    ],
    [
      fromRegistration({
        reviewed: true,
        reviewed_by: 'quiana.voss@example.com',
        reviewed_at: '2027-02-02 18:00:00.000Z',
      }),
      'Made from the $640 typed when signing up for Session 2, Oct 1. Reviewed by Quiana, Feb 2.',
    ],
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

  it("names the session as Camperships does, never CampMinder's raw name", () => {
    const row = aidRow({
      came_from: fromRegistration(),
      session_name: 'Counselor In-Training',
      session_type: 'scit',
    })
    renderGrid([row], row.request_id)
    const words =
      'Made from the $640 typed when signing up for SCIT, Oct 1. The aid form names another session.'
    expect(openedText()).toContain(words)
    expect(within(sessionCellOf('Pilar Birdsong')).getByText('check')).toHaveAttribute(
      'title',
      words
    )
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
    ['check', fromRegistration()],
  ] as const)('is no wider with "%s" on the list than a long name makes it', (_, from) => {
    drawText(100)
    renderGrid([
      aidRow({ came_from: from }),
      aidRow({ request_id: 'reqolder0000001', camper_name: 'Tariq Castellanos' }),
    ])
    expect(sessionWidth()).toBe('136px')
  })

  it('cuts a long session name, never the mark beside it', () => {
    renderGrid([
      aidRow({
        came_from: fromRegistration(),
        session_name: 'A Session With A Very Long Name Of Its Own',
      }),
    ])
    const mark = within(sessionCellOf('Pilar Birdsong')).getByText('check')
    const name = mark.previousElementSibling as HTMLElement
    expect(name).toHaveClass('min-w-0', 'truncate')
    expect(mark).toHaveClass('flex-none')
    // The line is as wide as its words up to the column's own cap (136 less its 18px), whatever the column is now.
    expect(mark.parentElement).toHaveClass('w-max')
    expect(mark.parentElement).toHaveStyle({ maxWidth: '118px' })
  })

  it('stays at its cap for a long name when no row has a mark', () => {
    drawText(100)
    renderGrid([aidRow()])
    expect(sessionWidth()).toBe('136px')
  })
})
