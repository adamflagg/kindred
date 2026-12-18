import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { SessionLineageAudit } from '../../hooks/useSessionLineageAudit'
import { SessionLineageAuditLine } from './SessionLineageAuditLine'

const audit = vi.hoisted((): { data: unknown } => ({ data: undefined }))
vi.mock('../../hooks/useSessionLineageAudit', () => ({
  useSessionLineageAudit: () => ({ data: audit.data }),
}))

const base: SessionLineageAudit = {
  loaded: true,
  unreviewed: [],
  length_changed: [],
  rows_without_session: 0,
}

beforeEach(() => {
  audit.data = base
})

/** A detail row: the session on its own line, the reason on the line below, in one list item. */
function expectRow(session: string, detail: string) {
  const row = screen.getByText(session).closest('li')
  expect(row).not.toBeNull()
  expect(within(row!).getByText(detail)).toBeInTheDocument()
}

describe('SessionLineageAuditLine', () => {
  it('renders nothing while loading or when there is nothing to show', () => {
    audit.data = undefined
    const { container, rerender } = render(<SessionLineageAuditLine />)
    expect(container).toBeEmptyDOMElement()
    audit.data = base
    rerender(<SessionLineageAuditLine />)
    expect(container).toBeEmptyDOMElement()
  })

  it('says when the matching list is not loaded', () => {
    audit.data = { ...base, loaded: false }
    render(<SessionLineageAuditLine />)
    expect(
      screen.getByText(
        'Session matching list not loaded — renamed sessions will read as new in year-over-year reports.'
      )
    ).toBeInTheDocument()
  })

  it('counts unreviewed sessions and reveals each with its reason on click', () => {
    audit.data = {
      ...base,
      unreviewed: [
        { year: 2027, cm_id: 9100001, name: 'Session A', kind: 'unreviewed_new_id' },
        { year: 2027, cm_id: 9100002, name: 'Session B', kind: 'unreviewed_renamed' },
        { year: 2027, cm_id: 9100003, name: 'Session C', kind: 'unreviewed_type_changed' },
        { year: 2027, cm_id: 9100004, name: 'Retreat D', kind: 'unreviewed_inherited_offset' },
      ],
    }
    render(<SessionLineageAuditLine />)
    expect(screen.getByText('4 sessions not yet matched to last year')).toBeInTheDocument()
    expect(screen.queryByText(/Session A/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expectRow('2027 · Session A', 'new session')
    expectRow('2027 · Session B', 'renamed')
    expectRow('2027 · Session C', 'program type changed')
    expectRow('2027 · Retreat D', 'carries a winter-retreat season shift')
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(screen.queryByText(/Session A/)).not.toBeInTheDocument()
  })

  it('counts a session with two reasons once and lists it once with both', () => {
    audit.data = {
      ...base,
      unreviewed: [
        { year: 2027, cm_id: 9100001, name: 'Retreat A', kind: 'unreviewed_inherited_offset' },
        { year: 2027, cm_id: 9100001, name: 'Retreat A', kind: 'unreviewed_renamed' },
        { year: 2027, cm_id: 9100002, name: 'Session B', kind: 'unreviewed_new_id' },
      ],
    }
    render(<SessionLineageAuditLine />)
    expect(screen.getByText('2 sessions not yet matched to last year')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(screen.getAllByText(/Retreat A/)).toHaveLength(1)
    expectRow('2027 · Retreat A', 'carries a winter-retreat season shift, renamed')
    expectRow('2027 · Session B', 'new session')
  })

  it('wraps detail rows rather than cutting them short in a narrow card', () => {
    audit.data = {
      ...base,
      unreviewed: [{ year: 2027, cm_id: 9100001, name: 'Session A', kind: 'unreviewed_renamed' }],
      length_changed: [
        { year: 2027, cm_id: 9100002, name: 'Session B', prev_nights: 6, nights: 5 },
      ],
    }
    const { container } = render(<SessionLineageAuditLine />)
    for (const show of screen.getAllByRole('button', { name: 'Show' })) fireEvent.click(show)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(container.querySelector('.truncate')).toBeNull()
  })

  it('uses the singular for one session', () => {
    audit.data = {
      ...base,
      unreviewed: [{ year: 2027, cm_id: 9100001, name: 'Session A', kind: 'unreviewed_new_id' }],
    }
    render(<SessionLineageAuditLine />)
    expect(screen.getByText('1 session not yet matched to last year')).toBeInTheDocument()
  })

  it('lists length changes as a separate muted line', () => {
    audit.data = {
      ...base,
      length_changed: [
        { year: 2027, cm_id: 9100001, name: 'Session A', prev_nights: 12, nights: 14 },
        { year: 2027, cm_id: 9100002, name: 'Session B', prev_nights: 6, nights: 5 },
      ],
    }
    render(<SessionLineageAuditLine />)
    expect(screen.getByText('2 sessions changed length since last year')).toBeInTheDocument()
    expect(screen.queryByText(/not yet matched/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expectRow('2027 · Session A', '12 → 14 nights')
    expectRow('2027 · Session B', '6 → 5 nights')
  })

  it('shows both lines with independent toggles', () => {
    audit.data = {
      ...base,
      unreviewed: [{ year: 2027, cm_id: 9100001, name: 'Session A', kind: 'unreviewed_new_id' }],
      length_changed: [
        { year: 2027, cm_id: 9100002, name: 'Session B', prev_nights: 6, nights: 5 },
      ],
    }
    render(<SessionLineageAuditLine />)
    const shows = screen.getAllByRole('button', { name: 'Show' })
    expect(shows).toHaveLength(2)
    fireEvent.click(shows[0]!)
    expect(screen.getByText(/Session A/)).toBeInTheDocument()
    expect(screen.queryByText(/Session B/)).not.toBeInTheDocument()
  })
})
