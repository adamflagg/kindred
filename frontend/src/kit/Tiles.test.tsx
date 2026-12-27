import { fireEvent, render, screen } from '@testing-library/react'
import { Clock, MapPin } from 'lucide-react'
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { CHIP_SHAPES, CHIP_TONES } from './chipLooks'
import { BandFigure, IconTile, StatDivider, StatItem, StatStrip, StatTile, LoudCard } from './Tiles'

function root(container: HTMLElement): HTMLElement {
  return container.firstElementChild as HTMLElement
}

const tokens = (classes: string) => classes.split(/\s+/).filter(Boolean).sort()

describe('StatTile', () => {
  it('metric draws the card-lodge p-4 tile with a 2xl tabular figure', () => {
    const { container } = render(<StatTile variant="metric" label="Enrolled" value="128" />)
    expect(root(container).className).toBe('card-lodge p-4')
    expect(screen.getByText('128').className).toBe(
      'text-foreground text-2xl font-bold tabular-nums'
    )
    expect(screen.getByText('Enrolled').className).toBe('text-muted-foreground text-sm font-medium')
  })

  it('metric with onOpen is a keyboard button with the cue', () => {
    const onOpen = vi.fn()
    const { container } = render(
      <StatTile variant="metric" label="Enrolled" value="128" onOpen={onOpen} />
    )
    const tile = root(container)
    expect(tile.getAttribute('role')).toBe('button')
    expect(tile.tabIndex).toBe(0)
    expect(tile.className).toBe(
      'card-lodge p-4 group cursor-pointer hover:bg-muted/30 transition-colors'
    )
    expect(tile.querySelector('svg.ml-auto')).not.toBeNull()
    fireEvent.keyDown(tile, { key: 'Enter' })
    fireEvent.keyDown(tile, { key: ' ' })
    fireEvent.keyDown(tile, { key: 'a' })
    expect(onOpen).toHaveBeenCalledTimes(2)
    fireEvent.click(tile)
    expect(onOpen).toHaveBeenCalledTimes(3)
  })

  it('metric without onOpen has no role, tabIndex or cue', () => {
    const { container } = render(<StatTile variant="metric" label="Enrolled" value="128" />)
    expect(root(container).hasAttribute('role')).toBe(false)
    expect(root(container).hasAttribute('tabindex')).toBe(false)
    expect(container.querySelector('svg')).toBeNull()
  })

  it('metric prefers badge over trend', () => {
    render(
      <StatTile
        variant="metric"
        label="Enrolled"
        value="128"
        badge={<b>chip</b>}
        trend={{ direction: 'up', text: '+5', ink: 'text-x' }}
      />
    )
    expect(screen.getByText('chip').parentElement?.className).toBe(
      'flex items-center text-sm font-medium tabular-nums'
    )
    expect(screen.queryByText('+5')).toBeNull()
  })

  it('metric trend picks the icon by direction and the ink from the caller', () => {
    const { container, rerender } = render(
      <StatTile
        variant="metric"
        label="Enrolled"
        value="128"
        trend={{ direction: 'up', text: '+5', ink: 'text-ink-a' }}
      />
    )
    const chip = screen.getByText('+5')
    expect(chip.className).toBe('flex items-center gap-0.5 text-sm font-medium text-ink-a')
    const up = container.querySelector('svg')?.getAttribute('class')
    expect(up).toContain('lucide-trending-up')
    expect(up).toContain('h-4 w-4')
    rerender(
      <StatTile
        variant="metric"
        label="Enrolled"
        value="128"
        trend={{ direction: 'down', text: '-5', ink: 'text-ink-b' }}
      />
    )
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('lucide-trending-down')
    rerender(
      <StatTile
        variant="metric"
        label="Enrolled"
        value="128"
        trend={{ direction: 'neutral', text: '0', ink: 'text-ink-c' }}
      />
    )
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('lucide-minus')
  })

  it('metric renders note, subtitle and detail lines', () => {
    const { container } = render(
      <StatTile
        variant="metric"
        label="Enrolled"
        value="128"
        note={2}
        subtitle="camper-sessions"
        detail="Last year 120"
        className="mt-4"
      />
    )
    expect(container.querySelector('sup')?.textContent).toBe('2')
    expect(screen.getByText('camper-sessions').className).toBe('text-muted-foreground mt-1 text-sm')
    expect(screen.getByText('Last year 120').className).toBe(
      'text-muted-foreground mt-0.5 text-xs tabular-nums'
    )
    expect(root(container).className).toBe('card-lodge p-4 mt-4')
  })

  it('compact defaults the value ink to text-foreground', () => {
    const { container } = render(<StatTile variant="compact" label="Enrolled" value="128" />)
    expect(root(container).className).toBe('card-lodge p-3')
    expect(screen.getByText('128').className).toBe('text-xl font-bold text-foreground')
    expect(screen.getByText('Enrolled').className).toBe('text-muted-foreground text-xs font-medium')
    expect(container.querySelectorAll('p')).toHaveLength(2)
  })

  it('compact takes the ink and sub from the caller', () => {
    render(
      <StatTile
        variant="compact"
        label="Enrolled"
        value="128"
        valueInk="text-red-600 dark:text-red-400"
        sub="camper-sessions"
      />
    )
    expect(screen.getByText('128').className).toBe(
      'text-xl font-bold text-red-600 dark:text-red-400'
    )
    expect(screen.getByText('camper-sessions').className).toBe('text-muted-foreground text-xs')
  })

  it('metric with an icon puts it small and muted before the label, the note mark after', () => {
    const { container } = render(
      <StatTile variant="metric" icon={Clock} label="Swaps" note={2} value="4" subtitle="why" />
    )
    const label = root(container).children[0] as HTMLElement
    expect(label.className).toBe(
      'text-muted-foreground flex items-center gap-1.5 text-sm font-medium'
    )
    expect(label.children[0]?.tagName.toLowerCase()).toBe('svg')
    expect(label.children[0]?.getAttribute('class')).toContain('h-4 w-4 shrink-0')
    expect(label.children[1]?.textContent).toBe('Swaps2')
    expect(screen.getByText('4').className).toBe('text-foreground text-2xl font-bold tabular-nums')
  })
})

describe('IconTile', () => {
  it('side draws the tinted chip left of the figure', () => {
    const { container } = render(
      <IconTile variant="side" icon={MapPin} tint="blue" value="12" label="Cities" />
    )
    expect(root(container).className).toBe('card-lodge p-4')
    const chip = container.querySelector('.rounded-lg') as HTMLElement
    expect(chip.className).toBe('rounded-lg bg-blue-500/10 p-2')
    expect(chip.querySelector('svg')?.getAttribute('class')).toContain('h-5 w-5 text-blue-500')
    expect(screen.getByText('12').className).toBe('text-foreground text-2xl font-bold')
    expect(screen.getByText('Cities').className).toBe('text-muted-foreground text-sm')
  })

  it('side-name truncates the name and titles it', () => {
    const { container } = render(
      <IconTile
        variant="side-name"
        icon={MapPin}
        tint="primary"
        name="Riverside Elementary"
        label="9% of campers"
      />
    )
    const name = screen.getByText('Riverside Elementary')
    expect(name.className).toBe('text-foreground truncate text-lg font-bold')
    expect(name.getAttribute('title')).toBe('Riverside Elementary')
    expect((name.parentElement as HTMLElement).className).toBe('min-w-0')
    expect(container.querySelector('.bg-primary\\/10')).not.toBeNull()
  })

  it('toggle with alert red tints box, chip, icon and value; without alert uses bg-muted/50 and no value ink', () => {
    const onClick = vi.fn()
    const { container, rerender } = render(
      <IconTile
        variant="toggle"
        icon={MapPin}
        label="Unresolved"
        value={3}
        alert="red"
        onClick={onClick}
        testId="stat-x"
      />
    )
    const button = screen.getByTestId('stat-x')
    expect(button.className).toBe(
      'flex cursor-pointer items-center gap-3 rounded-xl p-3 text-left transition-all bg-red-50 ring-1 ring-red-200 dark:bg-red-950/30 dark:ring-red-800'
    )
    expect(container.querySelector('.bg-red-100')).not.toBeNull()
    expect(container.querySelector('svg')?.getAttribute('class')).toBe(
      'lucide lucide-map-pin h-5 w-5 text-red-600 dark:text-red-400'
    )
    expect(screen.getByText('3').className).toBe(
      'text-lg font-semibold text-red-700 dark:text-red-300'
    )
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
    rerender(
      <IconTile
        variant="toggle"
        icon={MapPin}
        label="Unresolved"
        value={0}
        alert={null}
        onClick={onClick}
        testId="stat-x"
      />
    )
    expect(screen.getByTestId('stat-x').className).toBe(
      'flex cursor-pointer items-center gap-3 rounded-xl p-3 text-left transition-all bg-muted/50'
    )
    expect(screen.getByText('0').className).toBe('text-lg font-semibold')
  })

  it('toggle has no type attribute', () => {
    render(
      <IconTile variant="toggle" icon={MapPin} label="L" value={1} alert={null} onClick={vi.fn()} />
    )
    expect(screen.getByRole('button').hasAttribute('type')).toBe(false)
  })
})

describe('figure strip and band figure', () => {
  it('strip is one wrapping row; ruled adds the rule and the height of a control', () => {
    const { container } = render(<StatStrip>x</StatStrip>)
    expect(root(container).className).toBe('flex flex-wrap items-center gap-x-6 gap-y-2 text-sm')
    const ruled = render(<StatStrip ruled>x</StatStrip>).container
    expect(root(ruled).className).toBe('border-border/50 border-b py-2.5')
    expect((root(ruled).firstElementChild as HTMLElement).className).toBe(
      'flex min-h-[26px] flex-wrap items-center gap-x-6 gap-y-2 text-sm'
    )
  })

  it('item gap 1/2/3 and amber tone', () => {
    const cls = (el: ReactElement) => root(render(el).container).className
    expect(cls(<StatItem gap={1}>x</StatItem>)).toBe('flex items-center gap-1')
    expect(cls(<StatItem>x</StatItem>)).toBe('flex items-center gap-2')
    expect(cls(<StatItem gap={3}>x</StatItem>)).toBe('flex items-center gap-3')
    expect(cls(<StatItem tone="amber">x</StatItem>)).toBe(
      'flex items-center gap-2 text-amber-600 dark:text-amber-400'
    )
  })

  it('divider is a sm-only bar', () => {
    const { container } = render(<StatDivider />)
    expect(root(container).className).toBe('text-border hidden sm:inline')
    expect(root(container).textContent).toBe('|')
  })

  // 20px, the household page's size (owner, 2026-12-23, #3695).
  it('band figure: a 20px figure, white or amber, over a 12px label', () => {
    const { container } = render(<BandFigure value={4} label="campers" ink="amber" />)
    expect(root(container).className).toBe('text-right')
    const value = root(container).children[0] as HTMLElement
    const label = root(container).children[1] as HTMLElement
    expect(value.className).toBe('font-display text-xl font-bold tabular-nums text-amber-400')
    expect(label.className).toBe('text-forest-300 text-xs whitespace-nowrap')
    const white = render(<BandFigure value={4} label="parties" />).container
    expect((root(white).children[0] as HTMLElement).className).toBe(
      'font-display text-xl font-bold tabular-nums text-white'
    )
  })

  it('band figure money: an 18/20px Money figure, white unless the caller inks it, over an 11px nowrap label', () => {
    const { container } = render(<BandFigure variant="money" amount={1800} label="posted" />)
    expect(root(container).className).toBe('text-right')
    const value = root(container).children[0] as HTMLElement
    const label = root(container).children[1] as HTMLElement
    expect(value.tagName).toBe('SPAN')
    expect(value.className).toBe(
      'tabular-nums font-display block text-lg font-bold sm:text-xl text-white'
    )
    expect(value.textContent).toBe('$1,800')
    expect(label.tagName).toBe('SPAN')
    expect(label.className).toBe('text-forest-300 text-[11px] whitespace-nowrap')
    const missing = render(
      <BandFigure variant="money" amount={null} label="aid" ink="text-amber-300" />
    ).container
    expect((root(missing).children[0] as HTMLElement).textContent).toBe('—')
    expect((root(missing).children[0] as HTMLElement).className).toBe(
      'tabular-nums font-display block text-lg font-bold sm:text-xl text-amber-300'
    )
  })
})

describe('LoudCard', () => {
  const base = {
    tone: 'blue' as const,
    title: 'Early Registration',
    date: 'Dec 1',
    chip: 'First 24 hours',
    figure: '42',
    breakdown: [{ label: 'At Camp', value: '30' }],
  }

  it('draws the tone gradient and white text', () => {
    const { container } = render(<LoudCard {...base} />)
    expect(root(container).className).toBe(
      'relative overflow-hidden rounded-xl bg-gradient-to-br from-blue-600 to-blue-800 dark:from-blue-700 dark:to-blue-900 p-5 text-white shadow-lg '
    )
    expect(screen.getByText('Early Registration').className).toBe('text-lg font-bold')
    expect(screen.getByText('Dec 1').className).toBe('text-sm text-blue-100')
    // A kit Chip joins shape then tone, so its tokens compare as a set.
    expect(tokens(screen.getByText('First 24 hours').className)).toEqual(
      tokens(`${CHIP_SHAPES.pill} ${CHIP_TONES['on-dark']}`)
    )
    expect(screen.getByText('42').className).toBe('text-4xl font-bold tabular-nums')
  })

  it('upcoming dims the card and replaces the figure with its two lines', () => {
    const { container } = render(
      <LoudCard {...base} upcoming={{ title: 'Upcoming', note: 'Registration not yet open' }} />
    )
    expect(root(container).className).toContain('opacity-60')
    expect(screen.getByText('Upcoming').className).toBe('text-xl font-semibold text-white/80')
    expect(screen.getByText('Registration not yet open').className).toBe(
      'mt-1 text-sm text-blue-100'
    )
    expect(screen.queryByText('42')).toBeNull()
  })

  it('draws the change in white whichever way it goes', () => {
    render(<LoudCard {...base} change="+4 vs 2025" />)
    expect(screen.getByText('+4 vs 2025').className).toBe('text-sm font-medium text-white')
  })

  it('renders the breakdown row even when empty', () => {
    const { container } = render(<LoudCard {...base} breakdown={[]} />)
    const row = container.querySelector('div.mb-3.flex.gap-4.text-sm') as HTMLElement
    expect(row).not.toBeNull()
    expect(row.children).toHaveLength(0)
  })

  it('footnote uses mt-1 text-xs and the accent', () => {
    render(<LoudCard {...base} footnote="2025: 12" />)
    expect(screen.getByText('2025: 12').className).toBe('mt-1 text-xs text-blue-100')
  })

  it.each([
    ['purple', 'from-purple-600 to-purple-800 dark:from-purple-700 dark:to-purple-900'],
    ['blue', 'from-blue-600 to-blue-800 dark:from-blue-700 dark:to-blue-900'],
    ['emerald', 'from-emerald-700 to-emerald-900'],
  ] as const)('%s is deep enough for white and tint-100 text', (tone, gradient) => {
    const { container } = render(<LoudCard {...base} tone={tone} />)
    expect(root(container).className).toContain(gradient)
    expect(screen.getByText('Dec 1').className).toBe(`text-sm text-${tone}-100`)
  })

  it("is Day 1's alone", () => {
    const sources = import.meta.glob<string>('../**/*.tsx', {
      query: '?raw',
      import: 'default',
      eager: true,
    })
    const users = Object.entries(sources)
      .filter(
        ([path, text]) => !/^\.\/|\/kit\/|\.test\.tsx$/.test(path) && /\bLoudCard\b/.test(text)
      )
      .map(([path]) => path)
    expect(users).toEqual(['../pages/metrics/registration/Day1Page.tsx'])
  })
})
