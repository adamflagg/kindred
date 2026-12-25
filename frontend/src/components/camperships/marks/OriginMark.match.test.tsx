/** A request made for CampMinder's match reads "match": the origin chips know it. */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { INTAKE_WORDS, originOf, originReason } from '../intake/intakeModel'
import { PILL } from '../../../kit/kitStyles'
import { OriginMark } from './RequestMarks'

describe('the match origin', () => {
  it('is a chip of its own, outlined like added', () => {
    render(<OriginMark origin="match" title="Why it is here" />)
    const pill = screen.getByText('match')
    expect(pill.className).toBe(`${PILL.line} cursor-help`)
  })

  const live = { request_status: 'active' }

  it('reads a match-origin addition as the match, and says when and why in one line', () => {
    expect(originOf({ origin: 'match' }, live)).toBe('match')
    expect(
      originReason(
        { origin: 'match', added_at: '2027-03-04 02:00:00.000Z' },
        'Session 2',
        INTAKE_WORDS
      )
    ).toBe('Made Mar 3 for a match CampMinder posted. Change the match in CampMinder, not here.')
    expect(originReason({ origin: 'match' }, 'Session 2')).toBe(
      'Made for a match CampMinder posted. Change the match in CampMinder, not here.'
    )
  })

  it('leaves the other origins as they were', () => {
    expect(originOf({ origin: 'form' }, live)).toBeNull()
    expect(originOf({ origin: 'added' }, live)).toBe('added')
    expect(originOf({ origin: 'registration_ask', reviewed: false }, live)).toBe('check')
  })
})
