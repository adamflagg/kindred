import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { StatusPill } from '../../../kit/Pills'
import { STATUS_TONE } from './statusTone'

describe('StatusPill (§4.5; D19, D59)', () => {
  // Design language §11 (owner 10-09, "needs to be one line"): a chip never wraps. It truncates in a
  // narrow column and its title carries the full words. This replaces the 2026-10-02 two-line chip.
  it('stays on one line, truncating, with its full words in the title', () => {
    render(
      <StatusPill tone={STATUS_TONE.hold} title="Round 3 · Refused by finance on Apr 2">
        R3 · Refused by finance
      </StatusPill>
    )
    const pill = screen.getByText('R3 · Refused by finance')
    expect(pill).toHaveClass('truncate', 'max-w-full')
    expect(pill).not.toHaveClass('whitespace-normal')
    expect(pill).toHaveAttribute('title', 'Round 3 · Refused by finance on Apr 2')
  })

  it.each([
    ['hold', 'bg-red-100'],
    ['note', 'bg-amber-100'],
    // §9: emerald is retired in Camperships; the positive pill is the forest ok tone.
    ['accepted', 'text-forest-800'],
    ['round2', 'bg-sky-100'],
    ['round3', 'bg-purple-100'],
    ['cancelled', 'bg-stone-200'],
  ] as const)('dresses %s in its hue', (state, hue) => {
    render(<StatusPill tone={STATUS_TONE[state]}>{state}</StatusPill>)
    // §11: one chip size, 11.5/16 600, padding 1px 8px.
    expect(screen.getByText(state)).toHaveClass(
      'rounded-full',
      'px-2',
      'py-px',
      'text-[11.5px]',
      'font-semibold',
      hue
    )
  })
})
