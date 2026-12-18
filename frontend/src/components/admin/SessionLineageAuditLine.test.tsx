import { render, screen } from '@testing-library/react'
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

describe('SessionLineageAuditLine', () => {
  it('renders nothing while loading or when the list is loaded', () => {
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

  // Owner ruling on the first preview: the card carries no counts or lists of unmatched or
  // length-changed sessions (a lineage explorer will show them); the audit endpoint stays.
  it('shows no counts or lists for unmatched or length-changed sessions', () => {
    audit.data = {
      ...base,
      unreviewed: [
        { year: 2027, cm_id: 9100001, name: 'Session A', kind: 'unreviewed_new_id' },
        { year: 2027, cm_id: 9100002, name: 'Session B', kind: 'unreviewed_renamed' },
      ],
      length_changed: [
        { year: 2027, cm_id: 9100003, name: 'Session C', prev_nights: 6, nights: 5 },
      ],
    }
    const { container } = render(<SessionLineageAuditLine />)
    expect(container).toBeEmptyDOMElement()
  })
})
