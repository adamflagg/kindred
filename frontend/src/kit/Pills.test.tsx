import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { PILL, STRIP_BADGE_CLOSED } from './kitStyles'
import { CancelMark, ClosedChip, HouseholdChip, IdChip, StatusPill } from './Pills'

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

describe('StatusPill placement className', () => {
  it('appends a placement className after the tone', () => {
    render(
      <StatusPill tone="muted" className="flex-none">
        2nd
      </StatusPill>
    )
    const pill = screen.getByText('2nd')
    expect(pill).toHaveClass('text-muted-foreground', 'flex-none')
    expect(pill.className.endsWith('flex-none')).toBe(true)
    expect(pill.className).not.toMatch(/\s$/)
  })

  it('puts the help cursor between the tone and the placement className when titled', () => {
    render(
      <StatusPill tone="muted" title="why" className="flex-none">
        2nd
      </StatusPill>
    )
    const pill = screen.getByText('2nd')
    expect(pill).toHaveClass('cursor-help', 'flex-none')
    expect(pill.className).toBe(`${PILL.muted} cursor-help flex-none`)
  })

  it('renders the exact tone string when no className is given', () => {
    render(<StatusPill tone="muted">2nd</StatusPill>)
    expect(screen.getByText('2nd').className).toBe(PILL.muted)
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

describe('HouseholdChip (D32)', () => {
  it.each([
    [1, 'Johnson', 'bg-sky-100'],
    [2, 'Garcia', 'bg-purple-100'],
    // Conformance gap 3 (owner 10-10, "chip color is fine"): chip 3 is the kit's plain forest ok tone.
    [3, 'Chen', 'text-forest-800'],
  ] as const)('shows household %i · %s in its colour', (index, name, hue) => {
    render(<HouseholdChip index={index} name={name} />)
    expect(screen.getByText(`${index} · ${name}`)).toHaveClass(hue)
  })

  it('draws chip 3 in the forest ok tone (KIT_OK_BG / KIT_OK_INK), never emerald', () => {
    render(<HouseholdChip index={3} name="Chen" />)
    const chip = screen.getByText('3 · Chen')
    expect(chip.className).toContain('bg-[color-mix(in_oklab,var(--color-forest-200)_55%')
    expect(chip.className).not.toContain('emerald')
  })

  it.each([4, 7, 12])(
    'shows a fourth-or-later household %i in a neutral chip, not unstyled',
    (index) => {
      render(<HouseholdChip index={index} name="Sam" />)
      const chip = screen.getByText(`${String(index)} · Sam`)
      expect(chip).toHaveClass('bg-muted', 'rounded-md')
      expect(chip.className).not.toContain('undefined')
    }
  )
})

// CLOSED-SEASONS-DONE (owner ruling CSD-4): a closed season's strip counts 0 everywhere, plus one stone
// "Closed N" chip, so its requests don't seem to vanish. A kit chip (kit-first rule), not a hand-made pill.
describe('ClosedChip (CSD-4)', () => {
  const TITLE = 'Closed: this season is closed.'

  it('reads "Closed N" in stone, its count in tabular figures', () => {
    render(<ClosedChip count={576} title={TITLE} />)
    const chip = screen.getByTestId('closed-chip')
    expect(chip).toHaveTextContent('Closed 576')
    expect(chip.className).toBe(STRIP_BADGE_CLOSED)
    expect(STRIP_BADGE_CLOSED).toContain('bg-stone-100')
    expect(chip.querySelector('i')).toHaveTextContent('576')
  })

  it('draws a dash for a count nobody knows, never 0', () => {
    render(<ClosedChip count={null} title={TITLE} />)
    expect(screen.getByTestId('closed-chip')).toHaveTextContent('Closed —')
  })

  it('says what closed means in its title, and is not a link: there is nothing to open', () => {
    render(<ClosedChip count={2} title={TITLE} />)
    const chip = screen.getByTestId('closed-chip')
    expect(chip).toHaveAttribute('title', TITLE)
    expect(chip.tagName).toBe('SPAN')
    expect(screen.queryByRole('link')).toBeNull()
  })
})
