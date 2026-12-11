import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { PILL } from './kitStyles'
import { CancelMark, IdChip, StatusPill } from './Pills'

describe('StatusPill (§4.5; D19, D59)', () => {
  // Scan #3109: a titled pill keeps every tone class, the help cursor a class of its own.
  it('keeps its tone whole when titled, and adds the help cursor as its own class', () => {
    render(
      <StatusPill tone="muted" title="Waiting on the family since May 2">
        Waiting
      </StatusPill>
    )
    const pill = screen.getByText('Waiting')
    expect(pill).toHaveClass('text-muted-foreground', 'cursor-help')
  })
})

// Ruling 2026-10-01 (plan review): D27's chip, built rather than dropped.
describe('IdChip (D27: a matched CampMinder id shows as a highlighted chip under the name)', () => {
  it('shows the id highlighted, in monospace', () => {
    render(<IdChip id={1000002} />)
    expect(screen.getByText('1000002')).toHaveClass('font-mono', 'bg-amber-100')
  })
})

// Design language §11 rev1 (owner: "cancelled probably go with the circle slash before the name
// because a long name could force the chip offscreen"): a glyph before the name, never a chip.
describe('CancelMark', () => {
  it('draws a muted stone ⊘ carrying the cancellation as its title', () => {
    render(<CancelMark title="Cancelled May 14 (from CampMinder enrollment)" />)
    const mark = screen.getByText('⊘')
    expect(mark).toHaveAttribute('title', 'Cancelled May 14 (from CampMinder enrollment)')
    expect(mark.className).toContain('stone')
    expect(mark).not.toHaveClass('rounded-full')
  })
})

describe('the outlined "line" pill (approved final mock reports-yoy.html: the season basis P / r)', () => {
  it('is transparent with a 1px border, still one truncating line', () => {
    render(<StatusPill tone="line">P · to date</StatusPill>)
    const pill = screen.getByText('P · to date')
    expect(pill.className).toContain('border')
    expect(pill.className).toContain('bg-transparent')
    expect(pill.className).toContain('truncate')
  })
})

describe('PILL.amber', () => {
  // history-m2: the kit's --t-amber-bg is 30% in dark (cs-final.css:229), like the other tones.
  it('fills at 30% in dark', () => {
    expect(PILL.amber).toContain('dark:bg-amber-900/30')
    expect(PILL.amber).not.toContain('dark:bg-amber-900/50')
  })
})
