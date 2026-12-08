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
      const cell = marks[0]?.closest('[data-col="session"]') as HTMLElement
      expect(within(cell).getByText(/Session 3b|3b/)).toBeInTheDocument()
    }
  )
})
