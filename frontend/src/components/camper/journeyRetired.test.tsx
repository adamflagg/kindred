import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { HistoricalRecord } from '../../hooks/camper/types'
import { journeyRowsFromHistory } from './journeyRowModel'
import { JourneyRows } from './JourneyRows'

// PERSON-RETIRE (owner ruling OD-08 = a, "the mix"): the camper journey is history staff READ, so a row whose session
// CampMinder no longer returns keeps its place and wears the mark with its session name.
const history: HistoricalRecord[] = [
  {
    year: 2026,
    sessionName: 'Session 3b',
    sessionType: 'embedded',
    bunkName: 'B-7',
    sessionRetiredAt: '2026-09-14 18:00:00.000Z',
  },
  { year: 2025, sessionName: 'Session 2', sessionType: 'main', bunkName: 'B-3' },
]

// The mark's own cell comes straight after its row's session-bearing cells, so the session it qualifies is the
// nearest session cell before it.
function expectMarkUnderSession(mark: HTMLElement, sessionName: RegExp) {
  const markCell = mark.closest('[data-col="session-mark"]') as HTMLElement
  const cells = Array.from(markCell.parentElement?.children ?? [])
  const sessionCell = cells
    .slice(0, cells.indexOf(markCell))
    .reverse()
    .find((el) => el.getAttribute('data-col') === 'session') as HTMLElement
  expect(within(sessionCell).getByText(sessionName)).toBeInTheDocument()
}

describe('camper journey rows for a retired session (OD-08)', () => {
  it('carries the session stamp onto the row, and leaves a live row without one', () => {
    const rows = journeyRowsFromHistory(history, 2026)
    expect(rows[0]?.sessionRetiredAt).toBe('2026-09-14 18:00:00.000Z')
    expect(rows[1]?.sessionRetiredAt).toBeUndefined()
  })

  it.each(['full', 'compact'] as const)(
    'marks the retired row’s session in the %s variant',
    (variant) => {
      render(<JourneyRows rows={journeyRowsFromHistory(history, 2026)} variant={variant} />)
      const marks = screen.getAllByTestId('retired-mark')
      expect(marks).toHaveLength(1)
      expect(marks[0]).toHaveTextContent('No longer in CampMinder since Sep 14, 2026')
      expectMarkUnderSession(marks[0] as HTMLElement, /Session 3b|3b/)
    }
  )

  // The session column is `minmax(0, max-content)`: anything inside it widens it for EVERY row. A full-length chip in
  // that cell squeezed the 1fr cabin column to its icon on every row (screenshot review of #3431). So the mark gets a
  // grid cell of its own on the next line, starting at the session column and spanning through the badge: a spanning
  // item that crosses the flexible cabin track adds nothing to the session column's max-content width.
  it('keeps the mark out of the session cell, so the session column stays as wide as its names', () => {
    render(<JourneyRows rows={journeyRowsFromHistory(history, 2026)} variant="compact" />)
    const mark = screen.getByTestId('retired-mark')
    expect(mark.closest('[data-col="session"]')).toBeNull()
    const markCell = mark.closest('[data-col="session-mark"]') as HTMLElement
    expect(markCell.className.split(' ')).toEqual(
      expect.arrayContaining(['col-start-3', 'col-span-3', 'min-w-0'])
    )
  })

  // Prior years come from the server's journey (`session_retired_at`, mapped in `fetchCamperJourney`); they wear the
  // same mark in the same place as the current year's.
  it('marks a prior-year row the same way', () => {
    const prior: HistoricalRecord[] = [
      { year: 2026, sessionName: 'Session 2', sessionType: 'main', bunkName: 'B-3' },
      {
        year: 2023,
        sessionName: 'Session 4',
        sessionType: 'main',
        bunkName: 'B-9',
        sessionRetiredAt: '2026-11-03 07:00:00.000Z',
      },
    ]
    render(<JourneyRows rows={journeyRowsFromHistory(prior, 2026)} variant="full" />)
    const marks = screen.getAllByTestId('retired-mark')
    expect(marks).toHaveLength(1)
    expectMarkUnderSession(marks[0] as HTMLElement, /Session 4|4/)
  })
})
