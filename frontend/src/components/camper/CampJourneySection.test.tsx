/** The journey section every side panel shares: a camper's, an adult guest's, a household's. */
import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { TimelineRow } from '../../kit/Timeline'
import { CampJourneySection } from './PersonPanelParts'

const row: TimelineRow = {
  key: '2026',
  year: 2026,
  showYear: true,
  isCurrentYear: true,
  session: 'Family Camp 2',
  subtitle: undefined,
  cabin: 'Cabin 4',
  cabinRecorded: undefined,
  status: undefined,
  showNow: false,
}

const show = (props: Partial<ComponentProps<typeof CampJourneySection>> = {}) =>
  render(
    <CampJourneySection
      rows={[row]}
      isLoading={false}
      error={null}
      note={1}
      open
      onToggle={vi.fn()}
      {...props}
    />
  )
const title = () => document.querySelector('section > button')?.textContent

describe('CampJourneySection', () => {
  it('is headed Camp Journey unless a panel names it', () => {
    const { unmount } = show()
    expect(title()).toBe('Camp Journey1')
    unmount()
    show({ title: 'Family Camp history', testId: 'household-journey' })
    expect(title()).toBe('Family Camp history1')
    expect(screen.getByTestId('household-journey').tagName).toBe('SECTION')
  })

  it('prints a count line over the rows, and only with rows to count', () => {
    const { unmount } = show({ countLine: '2 family weekends' })
    const line = screen.getByText('2 family weekends')
    expect(line.compareDocumentPosition(screen.getByTestId('journey-rows'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    unmount()
    show({ countLine: '2 family weekends', rows: [], isLoading: true })
    expect(screen.queryByText('2 family weekends')).toBeNull()
    expect(screen.getByText('Loading...')).toBeInTheDocument()
  })

  it('is left out with no rows, unless there are words for it', () => {
    const { container, unmount } = show({ rows: [] })
    expect(container).toBeEmptyDOMElement()
    unmount()
    show({ rows: [], emptyText: 'No family camp history on file' })
    expect(screen.getByText('No family camp history on file')).toBeInTheDocument()
  })

  it('says a refresh failed with no rows too, where "none" may no longer be so', () => {
    const onRetry = vi.fn()
    const failed = { rows: [], refreshFailed: true, onRetry }
    const { unmount } = show({ ...failed, emptyText: 'No family camp history on file' })
    expect(screen.getByText('No family camp history on file')).toBeInTheDocument()
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    unmount()
    show(failed)
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
