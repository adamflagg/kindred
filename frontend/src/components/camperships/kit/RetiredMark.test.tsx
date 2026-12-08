import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { RETIRED_PILL, RETIRED_PILL_DARK } from './kitStyles'
import { RetiredMark } from './RetiredMark'
import { NOT_IN_CAMPMINDER, retiredMarkWords } from './words'

// PERSON-RETIRE (owner ruling OD-08 = a, "the mix", 2026-12-08; mock retire-looks "Mark = Chip"): a page staff READ
// marks a record CampMinder no longer returns with one neutral warm-grey chip, "No longer in CampMinder since
// <date>". A kit chip (kit-first rule), used the same way outside /aid.
describe('RetiredMark (OD-08)', () => {
  it('reads "No longer in CampMinder since <date>", with the date on camp time', () => {
    render(<RetiredMark retiredAt="2026-11-03 18:00:00.000Z" />)
    expect(screen.getByTestId('retired-mark')).toHaveTextContent(
      'No longer in CampMinder since Nov 3, 2026'
    )
  })

  it('draws nothing for a live record, so a caller can always render it', () => {
    const { container } = render(
      <>
        <RetiredMark retiredAt="" />
        <RetiredMark retiredAt={null} />
        <RetiredMark retiredAt={undefined} />
      </>
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('is the warm-grey pill: one line, 11.5px/600, fully rounded, 20px with its border', () => {
    render(<RetiredMark retiredAt="2026-11-03 18:00:00.000Z" />)
    const mark = screen.getByTestId('retired-mark')
    expect(mark.className).toBe(RETIRED_PILL)
    // The mock's .rt-pill: border hsl(30 10% 78%), fill hsl(36 14% 93%), ink hsl(30 8% 32%).
    expect(RETIRED_PILL).toContain('border-[hsl(30_10%_78%)]')
    expect(RETIRED_PILL).toContain('bg-[hsl(36_14%_93%)]')
    expect(RETIRED_PILL).toContain('text-[hsl(30_8%_32%)]')
    // The kit chip's shape (§6): 11.5/16 600, rounded-full, one line that truncates.
    expect(RETIRED_PILL).toContain('text-[11.5px]')
    expect(RETIRED_PILL).toContain('font-semibold')
    expect(RETIRED_PILL).toContain('rounded-full')
    expect(RETIRED_PILL).toContain('truncate')
    // 16px line + 1px padding top and bottom + a 1px border = the mock's 20px.
    expect(RETIRED_PILL).toContain('leading-4')
    expect(RETIRED_PILL).toContain('py-px')
    expect(RETIRED_PILL).toMatch(/(^| )border( |$)/)
  })

  it('has a dark variant for a dark hero: a white-tinted pill in cream ink', () => {
    render(<RetiredMark retiredAt="2026-11-03 18:00:00.000Z" dark />)
    const mark = screen.getByTestId('retired-mark')
    expect(mark.className).toBe(RETIRED_PILL_DARK)
    expect(RETIRED_PILL_DARK).toContain('border-white/28')
    expect(RETIRED_PILL_DARK).toContain('bg-white/12')
    expect(RETIRED_PILL_DARK).toContain('text-[#f3efe6]')
    expect(RETIRED_PILL_DARK).toContain('text-[11.5px]')
  })

  it('carries its full words and what they mean in its title (a chip truncates; §8)', () => {
    render(<RetiredMark retiredAt="2026-11-03 18:00:00.000Z" />)
    const title = screen.getByTestId('retired-mark').getAttribute('title') ?? ''
    expect(title).toContain('No longer in CampMinder since Nov 3, 2026')
    expect(title).toMatch(/comes back on its own/i)
    // An older season re-reads CampMinder weekly, not nightly, so the words promise no particular night.
    expect(title).not.toMatch(/next night/i)
    expect(title).toMatch(/next time the dashboard reads that season from CampMinder/i)
  })

  it('is not a link: there is nothing to open', () => {
    render(<RetiredMark retiredAt="2026-11-03 18:00:00.000Z" />)
    expect(screen.getByTestId('retired-mark').tagName).toBe('SPAN')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('exports its words for a caller that needs them as text (a CSV, a title)', () => {
    expect(retiredMarkWords('2026-09-14')).toBe('No longer in CampMinder since Sep 14, 2026')
    expect(NOT_IN_CAMPMINDER).toBe('Not in CampMinder')
  })
})
