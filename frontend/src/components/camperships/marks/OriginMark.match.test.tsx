/** A request made for CampMinder's match reads "match": the origin chips know it. */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { originOf, originTitle } from '../intake/intakeModel'
import { PILL } from '../../../kit/kitStyles'
import { OriginMark } from './RequestMarks'
import { MATCH_ORIGIN_WORD } from '../common/words'

describe('the match origin', () => {
  it('is a chip of its own, outlined like added and reg. ask', () => {
    render(<OriginMark origin="match" title="Why it is here" />)
    const pill = screen.getByText('match')
    expect(pill.className).toBe(`${PILL.line} cursor-help`)
    expect(MATCH_ORIGIN_WORD).toBe('match')
  })

  it('reads a match-origin addition as the match, and says where it came from', () => {
    expect(originOf({ origin: 'match' })).toBe('match')
    expect(originTitle({ origin: 'match' })).toBe(
      "From CampMinder's match: the dashboard made this request for a match CampMinder posted. The match changes in CampMinder, not here."
    )
  })

  it('leaves the other origins as they were', () => {
    expect(originOf({ origin: 'form' })).toBeNull()
    expect(originOf({ origin: 'added' })).toBe('added')
    expect(originOf({ origin: 'registration_ask', reviewed: false })).toBe('reg_ask_review')
  })
})
