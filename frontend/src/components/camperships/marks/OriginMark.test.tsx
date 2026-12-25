/**
 * Where a request came from (design-language rule 9; owner 2026-12-24): "added" (staff made it with Add a Request…),
 * "match" (made for a match CampMinder posted) and the amber "check" (made from registration, and still to be reviewed).
 * One short word each, so a list column never grows for it; the reason is a line of its own.
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { PILL } from '../../../kit/kitStyles'
import { OriginMark } from './RequestMarks'
import { ORIGIN_WORDS } from './words'

describe('OriginMark', () => {
  it.each([
    ['added', 'added', PILL.line],
    ['match', 'match', PILL.line],
    ['check', 'check', PILL.amber],
  ] as const)('%s reads "%s" on the StatusPill tone it is given', (origin, words, tone) => {
    render(<OriginMark origin={origin} title="Why it is here" />)
    const pill = screen.getByText(words)
    // the StatusPill dress: one line (truncate), 11.5/16 600, plus the help cursor a titled chip wears
    expect(pill.className).toBe(`${tone} cursor-help`)
    expect(pill).toHaveClass('truncate', 'text-[11.5px]', 'font-semibold')
    expect(pill).toHaveAttribute('title', 'Why it is here')
  })

  it('has one short word for each', () => {
    expect(ORIGIN_WORDS).toEqual({
      added: 'added',
      match: 'match',
      check: 'check',
    })
  })
})
