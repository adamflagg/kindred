import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { PILL } from '../../../kit/kitStyles'
import type { ConfirmationOut } from '../../../types/api-generated'
import { CM_PENDING_WORD } from '../requests/views'
import { ConfirmationState, FormSourceMark } from './RequestMarks'

function confirmation(over: Partial<ConfirmationOut>): ConfirmationOut {
  return {
    status: 'confirmed',
    locked: 1800,
    in_campminder: 1800,
    gap: 0,
    on: '2027-03-12',
    reconciled: true,
    family_unplaced: 0,
    shares: [],
    ...over,
  }
}

describe('ConfirmationState (D59; mockups/posted-words.html E)', () => {
  // Owner V1 (10-03): one vocabulary with the grid's CM ✓ chip, so a tick awaiting the sync reads "pending".
  it("reads pending, quietly, in the CM ✓ chip's own word", () => {
    render(<ConfirmationState confirmation={confirmation({ status: 'awaiting_sync', on: null })} />)
    expect(CM_PENDING_WORD).toBe('pending')
    expect(screen.getByText(CM_PENDING_WORD)).toHaveClass('bg-muted')
    expect(screen.queryByText(/tonight/)).toBeNull()
  })

  // §9: the positive state reads in the forest ok tone (emerald retired), on one line (§11).
  it('reads ✓ confirmed with its date, in the forest ok tone, on one line', () => {
    render(<ConfirmationState confirmation={confirmation({})} />)
    const pill = screen.getByText('✓ confirmed Mar 12')
    expect(pill).toHaveClass('text-forest-800')
    expect(pill).not.toHaveClass('whitespace-normal')
  })

  it("names CampMinder's figure only when it disagrees, and the gap exactly (D74)", () => {
    render(
      <ConfirmationState
        confirmation={confirmation({
          status: 'short',
          locked: 2400,
          in_campminder: 2399.72,
          gap: -0.28,
        })}
      />
    )
    expect(screen.getByText('CampMinder shows $2,399.72')).toBeInTheDocument()
    expect(screen.getByText('short $0.28')).toHaveClass('bg-amber-100')
  })

  it('reads over, and Missing in CM (owner V1), in amber', () => {
    const { unmount } = render(
      <ConfirmationState
        confirmation={confirmation({ status: 'over', locked: 1200, in_campminder: 1500, gap: 300 })}
      />
    )
    expect(screen.getByText('over $300')).toHaveClass('bg-amber-100')
    unmount()
    render(
      <ConfirmationState
        confirmation={confirmation({ status: 'not_in_campminder', in_campminder: 0 })}
      />
    )
    expect(screen.getByText('Missing in CM')).toHaveClass('bg-amber-100')
    expect(screen.queryByText(/not in CampMinder/)).toBeNull()
  })

  it('reads reversed with its date, in stone', () => {
    render(
      <ConfirmationState confirmation={confirmation({ status: 'reversed', on: '2027-06-03' })} />
    )
    expect(screen.getByText('reversed Jun 3')).toHaveClass('bg-stone-200')
  })
})

describe('FormSourceMark (design-language rule 9: which form a figure came from)', () => {
  // Adult aid form mock K1 (a), owner 10-29: an outlined chip, the one mark Form intake and the household page share.
  it('marks the adult aid form as an outlined chip, its title saying which form it is', () => {
    render(<FormSourceMark source="google_form" title="The adult aid form, filed Nov 5" />)
    const mark = screen.getByText('adult aid form')
    expect(mark.className).toBe(`${PILL.line} cursor-help`)
    expect(mark).toHaveAttribute('title', 'The adult aid form, filed Nov 5')
  })

  it("names CampMinder's form in chip words (CM, never CampMinder, in a chip)", () => {
    render(<FormSourceMark source="campminder" />)
    expect(screen.getByText('CM form').className).toBe(PILL.line)
  })
})
