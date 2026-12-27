import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HouseholdLinkChip, NameChips, NameWithChip, fitChips } from './NameChips'

describe('fitChips', () => {
  it('fits whole chips and keeps room for "+N" while some are left over', () => {
    // three chips of 80px, 4px gap, 34px reserved for "+N": 84 + 84 + 34 = 202 <= 210, a third would need 286
    expect(fitChips([80, 80, 80], 210, 5)).toBe(2)
  })
  it('needs no reserve when every name fits', () => {
    expect(fitChips([80, 80], 168, 2)).toBe(2)
  })
  it('shows none when not even one fits beside "+N" (review focus 5)', () => {
    expect(fitChips([120], 100, 4)).toBe(0)
  })
  it('never fits a later chip after an earlier one failed', () => {
    expect(fitChips([200, 10], 150, 2)).toBe(0)
  })
})

describe('NameChips', () => {
  it('renders every chip as a link with its title and days, then the count of the rest', () => {
    render(
      <MemoryRouter>
        <NameChips
          total={5}
          chips={[
            {
              key: '1',
              label: 'Garcia',
              days: 12,
              late: true,
              href: '/aid/households/1000002',
              title: 'Open the Garcia household · waiting 12 days',
            },
            {
              key: '2',
              label: 'Chen',
              days: 3,
              href: '/aid/households/1000003',
              title: 'Open the Chen household · waiting 3 days',
            },
          ]}
        />
      </MemoryRouter>
    )
    const garcia = screen.getByRole('link', { name: /Garcia/ })
    expect(garcia).toHaveAttribute('title', 'Open the Garcia household · waiting 12 days')
    expect(garcia).toHaveTextContent('Garcia12d')
    expect(screen.getByTestId('chips-more')).toHaveTextContent('+3') // jsdom measures 0px: every chip fits, 5 − 2 = 3
  })
  it('the chips are links in the kit link ink, primary green (ruling V11)', () => {
    render(
      <MemoryRouter>
        <NameChips
          total={1}
          chips={[
            {
              key: '1',
              label: 'Garcia',
              href: '/aid/households/1',
              title: 'Open the Garcia household',
            },
          ]}
        />
      </MemoryRouter>
    )
    const chip = screen.getByRole('link', { name: 'Garcia' })
    expect(chip.className).toMatch(/text-primary/)
    expect(chip.className).not.toMatch(/text-foreground/)
  })
  it('"+N" says who it stands for, never nobody (audit X1)', () => {
    render(
      <MemoryRouter>
        <NameChips
          total={5}
          chips={[
            { key: '1', label: 'Garcia', title: 'Open the Garcia household' },
            { key: '2', label: 'Chen', title: 'Open the Chen household' },
          ]}
        />
      </MemoryRouter>
    )
    // jsdom measures 0px, so both chips show and the three past the list are unnamed.
    expect(screen.getByTestId('chips-more')).toHaveAttribute('title', '3 more')
  })
})

describe('NameChips measured layout', () => {
  let resizeCallback: (() => void) | undefined

  beforeEach(() => {
    // 210px room, 80px chips, 4px gap, 34px "+N" reserve: two chips fit (84 + 84 + 34 = 202), a third does not
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(210)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 80,
      height: 22,
      top: 0,
      left: 0,
      right: 80,
      bottom: 22,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    class FakeResizeObserver {
      constructor(cb: () => void) {
        resizeCallback = cb
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    resizeCallback = undefined
  })

  it('"+N" names the hidden chips, then counts the households past the list (audit X1)', () => {
    render(
      <MemoryRouter>
        <NameChips
          total={5}
          chips={[
            { key: '1', label: 'Garcia', title: 'Garcia' },
            { key: '2', label: 'Chen', title: 'Chen' },
            { key: '3', label: 'Patel', title: 'Patel' },
          ]}
        />
      </MemoryRouter>
    )
    expect(screen.getByTestId('chips-more')).toHaveTextContent('+3')
    expect(screen.getByTestId('chips-more')).toHaveAttribute('title', 'Patel · 2 more')
  })

  describe('a first name too long for the cell (owner, 2026-12-23: the cell always shows a family)', () => {
    const LONG = 'Alexandra & Maximilian Sam-Lindqvist-Okafor'
    const chips = [
      { key: '1', label: LONG, days: 12, href: '/aid/households/1000002', title: `Open ${LONG}` },
      { key: '2', label: 'Garcia', href: '/aid/households/1000003', title: 'Garcia' },
    ]
    const show = (total: number, list = chips) =>
      render(
        <MemoryRouter>
          <NameChips total={total} chips={list} />
        </MemoryRouter>
      )
    const els = (container: HTMLElement) => [
      ...container.querySelectorAll<HTMLElement>('[data-chip]'),
    ]
    beforeEach(() => {
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        width: 300,
        height: 22,
        top: 0,
        left: 0,
        right: 300,
        bottom: 22,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      })
    })

    it('stays, cut to the room beside "+N", and "+N" counts only the others', () => {
      const { container } = show(3)
      expect(els(container)[0]?.style.display).toBe('')
      expect(els(container)[0]?.style.maxWidth).toBe('172px') // 210 less the 4px gap and the 34px for "+N"
      expect(els(container)[1]?.style.display).toBe('none')
      expect(screen.getByTestId('chips-more')).toHaveTextContent('+2')
      expect(screen.getByTestId('chips-more')).toHaveAttribute('title', 'Garcia · 1 more')
    })

    it('takes the whole cell when nobody else is waiting', () => {
      const { container } = show(1, chips.slice(0, 1))
      expect(els(container)[0]?.style.maxWidth).toBe('206px')
      expect(screen.queryByTestId('chips-more')).toBeNull()
    })

    it('cuts the name, never the days, and keeps the full name in its title', () => {
      show(3)
      expect(screen.getByText(LONG)).toHaveClass('min-w-0', 'truncate')
      expect(screen.getByText('12d')).toHaveClass('flex-none')
      expect(screen.getByRole('link', { name: /Alexandra/ })).toHaveAttribute(
        'title',
        `Open ${LONG}`
      )
    })

    it('is whole again once the cell has room', () => {
      const { container } = show(3)
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900)
      act(() => resizeCallback?.())
      expect(els(container)[0]?.style.maxWidth).toBe('')
      expect(els(container)[1]?.style.display).toBe('')
    })
  })

  it('keeps a chip hidden after a re-measure that leaves the count unchanged', () => {
    const chips = [
      { key: '1', label: 'Garcia', href: '/aid/households/1000002', title: 'Garcia' },
      { key: '2', label: 'Chen', href: '/aid/households/1000003', title: 'Chen' },
      { key: '3', label: 'Okafor', href: '/aid/households/1000004', title: 'Okafor' },
    ]
    const { container } = render(
      <MemoryRouter>
        <NameChips total={5} chips={chips} />
      </MemoryRouter>
    )
    const els = () => [...container.querySelectorAll<HTMLElement>('[data-chip]')]
    expect(els()[0]?.style.display).toBe('')
    expect(els()[1]?.style.display).toBe('')
    expect(els()[2]?.style.display).toBe('none')
    expect(screen.getByTestId('chips-more')).toHaveTextContent('+3')

    // the ResizeObserver fires again; the count stays 2, so React does not re-render
    act(() => resizeCallback?.())
    expect(els()[2]?.style.display).toBe('none')
    expect(screen.getByTestId('chips-more')).toHaveTextContent('+3')
  })
})

const wrap = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>)

describe('HouseholdLinkChip', () => {
  it('is one link to the household, with ⌂ and the household label, in the name-chip dress (22px, 12px, primary ink)', () => {
    wrap(
      <HouseholdLinkChip
        label="Mia & Noah Johnson"
        href="/aid/household/h1"
        title="Open the Mia & Noah Johnson household"
      />
    )
    const link = screen.getByRole('link', { name: /Mia & Noah Johnson/ })
    expect(link).toHaveAttribute('href', '/aid/household/h1')
    expect(link).toHaveAttribute('title', 'Open the Mia & Noah Johnson household')
    expect(link).toHaveClass(
      'h-[22px]',
      'text-[12px]',
      'text-primary',
      'rounded-full',
      'flex-none',
      'whitespace-nowrap'
    )
    expect(link.querySelector('svg')).not.toBeNull()
  })

  it('never drops: no measuring, no "+N", whatever the room', () => {
    wrap(<HouseholdLinkChip label="Wei & Lin Chen" href="/aid/household/h2" />)
    expect(screen.getByRole('link')).toBeVisible()
    expect(screen.queryByTestId('chips-more')).toBeNull()
  })

  it('titles itself with its label when given no title (§8)', () => {
    wrap(<HouseholdLinkChip label="Wei & Lin Chen" href="/aid/household/h2" />)
    expect(screen.getByRole('link')).toHaveAttribute('title', 'Wei & Lin Chen')
  })

  it('takes at most 45% of the cell: a long label cuts with an ellipsis, the FULL label in its native title', () => {
    const label = 'Alexandra & Maximilian Sam-Lindqvist-Okafor'
    wrap(<HouseholdLinkChip label={label} href="/aid/household/h3" />)
    const link = screen.getByRole('link')
    // flex-none with a max-width: its own width up to 45%, and min-w-0 so that cap can win over its content
    expect(link).toHaveClass('max-w-[45%]', 'min-w-0', 'flex-none')
    expect(link).toHaveAttribute('title', label)
    const words = screen.getByText(label)
    expect(words).not.toBe(link) // the label is its own box, so it is what cuts (the ⌂ stays)
    expect(words).toHaveClass('min-w-0', 'truncate')
  })

  it('keeps the full label in its title when the page titles it', () => {
    const label = 'Alexandra & Maximilian Sam-Lindqvist-Okafor'
    wrap(
      <HouseholdLinkChip
        label={label}
        href="/aid/household/h3"
        title={`Open the ${label} household`}
      />
    )
    expect(screen.getByRole('link').getAttribute('title')).toContain(label)
  })

  it('with no household is a dashed muted "no household" chip that is not a link, its reason in its title', () => {
    wrap(<HouseholdLinkChip href={null} />)
    expect(screen.queryByRole('link')).toBeNull()
    const chip = screen.getByText('no household')
    expect(chip).toHaveClass('border-dashed', 'text-muted-foreground', 'cursor-help', 'h-[22px]')
    expect(chip).not.toHaveClass('text-primary')
    expect(chip.getAttribute('title')).toMatch(/no household/)
  })
})

describe('NameWithChip', () => {
  it('cuts the name and keeps the chip whole: the name shrinks (min-w-0, truncate), the chip does not', () => {
    wrap(
      <NameWithChip
        name={<span>Theodore Sam-Lindqvist</span>}
        chip={<HouseholdLinkChip href={null} />}
      />
    )
    const name = screen.getByText('Theodore Sam-Lindqvist').parentElement as HTMLElement
    expect(name).toHaveClass('min-w-0', 'truncate')
    const box = name.parentElement as HTMLElement
    expect(box).toHaveClass('flex', 'min-w-0', 'items-center')
    // the chip comes after the name, as its own flex item
    expect(box.lastElementChild).toHaveTextContent('no household')
  })
})
