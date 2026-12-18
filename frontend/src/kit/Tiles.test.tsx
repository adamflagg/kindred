import { fireEvent, render, screen } from '@testing-library/react'
import { Clock, MapPin } from 'lucide-react'
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

import {
  BandFigure,
  IconTile,
  ScoreFigure,
  ScorePanel,
  StatDivider,
  StatItem,
  StatStrip,
  StatTile,
  TierHeroCard,
} from './Tiles'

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

  it('labelled adds tabular-nums only when tabular', () => {
    const { container, rerender } = render(
      <StatTile variant="labelled" icon={Clock} label="Swaps" value="4" sub="why" tabular />
    )
    expect(root(container).className).toBe('border-border bg-card rounded-lg border p-4')
    expect(screen.getByText('4').className).toBe('text-foreground text-2xl font-bold tabular-nums')
    expect(screen.getByText('why').className).toBe('text-muted-foreground mt-1 text-xs')
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('h-3.5 w-3.5')
    rerender(<StatTile variant="labelled" icon={Clock} label="Swaps" value="4" />)
    expect(screen.getByText('4').className).toBe('text-foreground text-2xl font-bold')
    expect(container.querySelector('p')).toBeNull()
  })

  it('tinted red uses the red box and ink', () => {
    const { container } = render(
      <StatTile variant="tinted" tone="red" icon={Clock} label="Wait" value="9" />
    )
    expect(root(container).className).toBe(
      'rounded-lg border border-red-200 bg-red-50/50 p-4 dark:border-red-800 dark:bg-red-950/30'
    )
    expect(screen.getByText('9').className).toBe(
      'mt-1 text-2xl font-bold text-red-700 dark:text-red-400'
    )
    expect(screen.getByText('Wait').className).toBe(
      'flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400'
    )
  })

  it('tinted green uses the green box and ink', () => {
    const { container } = render(
      <StatTile variant="tinted" tone="green" icon={Clock} label="Wait" value="9" />
    )
    expect(root(container).className).toBe(
      'rounded-lg border border-green-200 bg-green-50/50 p-4 dark:border-green-800 dark:bg-green-950/30'
    )
    expect(screen.getByText('9').className).toBe(
      'mt-1 text-2xl font-bold text-green-700 dark:text-green-400'
    )
  })

  it('caps puts the tone class on the root and the testId on it', () => {
    const { container } = render(
      <StatTile
        variant="caps"
        toneClass="tone-x"
        label="Matched"
        value={3}
        testId="compare-tile-match"
      />
    )
    expect(root(container).className).toBe('flex flex-col gap-1 rounded-2xl border-2 p-3 tone-x')
    expect(root(container).getAttribute('data-testid')).toBe('compare-tile-match')
    expect(screen.getByText('Matched').className).toBe(
      'text-xs font-bold tracking-wider uppercase opacity-80'
    )
    expect(screen.getByText('3').className).toBe('text-xl font-bold tabular-nums')
  })

  it('caps without a testId has no data-testid', () => {
    const { container } = render(
      <StatTile variant="caps" toneClass="tone-x" label="Added" value={1} />
    )
    expect(root(container).hasAttribute('data-testid')).toBe(false)
  })

  it('caps-row puts label and figure in one baseline row and renders the summary only when given', () => {
    const { container, rerender } = render(
      <StatTile variant="caps-row" toneClass="tone-y" label="Added" value={2} summary="Oak, Pine" />
    )
    expect(root(container).className).toBe('flex flex-col gap-1 rounded-2xl border-2 p-3 tone-y')
    const head = root(container).firstElementChild as HTMLElement
    expect(head.className).toBe('flex items-baseline justify-between gap-2')
    expect(head.children).toHaveLength(2)
    expect(screen.getByText('Oak, Pine').className).toBe('truncate text-xs opacity-80')
    rerender(<StatTile variant="caps-row" toneClass="tone-y" label="Added" value={0} />)
    expect(container.querySelector('p')).toBeNull()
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

  it('top maps green to the forest chip and neutral trend to amber', () => {
    const { container } = render(
      <IconTile
        variant="top"
        icon={MapPin}
        chip="green"
        value="128"
        label="Total Campers"
        sub="all sessions"
        trend="neutral"
      />
    )
    const chip = container.querySelector('.rounded-xl') as HTMLElement
    expect(chip.className).toBe(
      'flex h-10 w-10 items-center justify-center rounded-xl bg-forest-100 dark:bg-forest-900/30 text-forest-600 dark:text-forest-400'
    )
    const trend = container.querySelector('.text-amber-600') as HTMLElement
    expect(trend.className).toBe('flex items-center gap-1 text-xs font-medium text-amber-600')
    expect(screen.getByText('128').className).toBe('stat-card-value text-2xl')
    expect(screen.getByText('Total Campers').className).toBe('text-muted-foreground mt-1 text-xs')
    expect(screen.getByText('all sessions').className).toBe(
      'text-muted-foreground/70 mt-0.5 text-xs'
    )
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

describe('ScorePanel', () => {
  it('production panel is dashed amber', () => {
    const { container } = render(
      <ScorePanel title="Live" tone="production">
        <i>x</i>
      </ScorePanel>
    )
    expect(root(container).className).toBe(
      'rounded-xl border-2 p-4 border-dashed border-amber-400 bg-amber-50/40 dark:bg-amber-900/20'
    )
    expect(screen.getByText('Live').className).toBe('mb-3 truncate text-sm font-semibold')
    expect(screen.getByText('x').parentElement?.className).toBe('grid grid-cols-2 gap-3 text-sm')
  })

  it('bark and forest panels carry their tint', () => {
    const { container, rerender } = render(
      <ScorePanel title="A" tone="bark">
        <i>x</i>
      </ScorePanel>
    )
    expect(root(container).className).toBe(
      'rounded-xl border-2 p-4 border-bark-200 bg-bark-50 dark:border-bark-700 dark:bg-bark-900/20'
    )
    rerender(
      <ScorePanel title="A" tone="forest">
        <i>x</i>
      </ScorePanel>
    )
    expect(root(container).className).toBe(
      'rounded-xl border-2 p-4 border-forest-200 bg-forest-50 dark:border-forest-700 dark:bg-forest-900/20'
    )
  })

  it('missing panel draws the dashed muted placeholder with its words', () => {
    const { container } = render(
      <ScorePanel title="Left" tone="missing">
        Not available
      </ScorePanel>
    )
    expect(root(container).className).toBe('border-muted rounded-xl border-2 border-dashed p-4')
    expect(screen.getByText('Left').className).toBe(
      'text-muted-foreground mb-2 truncate text-sm font-medium'
    )
    expect(screen.getByText('Not available').className).toBe('text-muted-foreground/60 text-sm')
  })
})

describe('ScoreFigure', () => {
  it('figure with aside sits in a baseline row', () => {
    render(<ScoreFigure label="Staff" value="90%" ink="good" aside="(9/10)" />)
    const value = screen.getByText('90%')
    expect(value.tagName).toBe('SPAN')
    expect(value.className).toBe('text-xl font-bold text-forest-600')
    expect(value.parentElement?.className).toBe('flex items-baseline gap-1')
    expect(screen.getByText('(9/10)').className).toBe('text-muted-foreground text-xs')
    expect(screen.getByText('Staff').className).toBe(
      'text-muted-foreground text-xs tracking-wider uppercase'
    )
  })

  it('figure without aside is a bare 20px div', () => {
    render(<ScoreFigure label="Isolated" value={2} ink="warn" />)
    const value = screen.getByText('2')
    expect(value.tagName).toBe('DIV')
    expect(value.className).toBe('text-xl font-bold text-amber-600')
  })

  it('ink good/warn/bad map to forest/amber/red 600', () => {
    const { rerender } = render(<ScoreFigure label="L" value="v" ink="good" />)
    expect(screen.getByText('v').className).toContain('text-forest-600')
    rerender(<ScoreFigure label="L" value="v" ink="warn" />)
    expect(screen.getByText('v').className).toContain('text-amber-600')
    rerender(<ScoreFigure label="L" value="v" ink="bad" />)
    expect(screen.getByText('v').className).toContain('text-red-600')
  })
})

describe('figure strip and band figure', () => {
  it('strip is one wrapping row; ruled adds the rule and min-h-10', () => {
    const { container } = render(<StatStrip>x</StatStrip>)
    expect(root(container).className).toBe('flex flex-wrap items-center gap-x-6 gap-y-2 text-sm')
    const ruled = render(<StatStrip ruled>x</StatStrip>).container
    expect(root(ruled).className).toBe('border-border/50 border-b py-2.5')
    expect((root(ruled).firstElementChild as HTMLElement).className).toBe(
      'flex min-h-10 flex-wrap items-center gap-x-6 gap-y-2 text-sm'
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

  it('band figure: amber ink, responsive 10px label', () => {
    const { container } = render(
      <BandFigure value={4} label="campers" ink="amber" labelSize="responsive" />
    )
    expect(root(container).className).toBe('text-right')
    const value = root(container).children[0] as HTMLElement
    const label = root(container).children[1] as HTMLElement
    expect(value.className).toBe(
      'font-display text-xl font-bold text-amber-400 tabular-nums sm:text-2xl'
    )
    expect(label.className).toBe('text-forest-300 text-[10px] sm:text-xs')
    const xs = render(<BandFigure value={4} label="parties" />).container
    expect((root(xs).children[0] as HTMLElement).className).toBe(
      'font-display text-xl font-bold text-white tabular-nums sm:text-2xl'
    )
    expect((root(xs).children[1] as HTMLElement).className).toBe('text-forest-300 text-xs')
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

describe('TierHeroCard', () => {
  const base = {
    tone: 'blue' as const,
    title: 'Early Registration',
    date: 'Dec 1',
    chip: 'First 2 days',
    figure: '42',
    breakdown: [{ label: 'At Camp', value: '30' }],
  }

  it('draws the tone gradient and white text', () => {
    const { container } = render(<TierHeroCard {...base} />)
    expect(root(container).className).toBe(
      'relative overflow-hidden rounded-xl bg-gradient-to-br from-blue-500 to-blue-700 dark:from-blue-600 dark:to-blue-800 p-5 text-white shadow-lg '
    )
    expect(screen.getByText('Early Registration').className).toBe('text-lg font-bold')
    expect(screen.getByText('Dec 1').className).toBe('text-sm text-blue-200')
    // A kit Chip joins shape then tone, so its tokens compare as a set.
    expect(tokens(screen.getByText('First 2 days').className)).toEqual(
      tokens('rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-medium')
    )
    expect(screen.getByText('42').className).toBe('text-4xl font-bold tabular-nums')
  })

  it('upcoming dims the card and replaces the figure with its two lines', () => {
    const { container } = render(
      <TierHeroCard {...base} upcoming={{ title: 'Upcoming', note: 'Registration not yet open' }} />
    )
    expect(root(container).className).toContain('opacity-60')
    expect(screen.getByText('Upcoming').className).toBe('text-xl font-semibold text-white/80')
    expect(screen.getByText('Registration not yet open').className).toBe(
      'mt-1 text-sm text-blue-200'
    )
    expect(screen.queryByText('42')).toBeNull()
  })

  it('pending change uses the accent at 12px, delta change the caller ink', () => {
    const { rerender } = render(
      <TierHeroCard {...base} change={{ kind: 'pending', text: 'updates tomorrow' }} />
    )
    expect(screen.getByText('updates tomorrow').className).toBe(
      'text-xs font-normal whitespace-nowrap text-blue-200'
    )
    rerender(
      <TierHeroCard
        {...base}
        change={{ kind: 'delta', text: '+4 vs 2025', ink: 'text-forest-300' }}
      />
    )
    expect(screen.getByText('+4 vs 2025').className).toBe('text-sm font-medium text-forest-300')
  })

  it('renders the breakdown row even when empty', () => {
    const { container } = render(<TierHeroCard {...base} breakdown={[]} />)
    const row = container.querySelector('div.mb-3.flex.gap-4.text-sm') as HTMLElement
    expect(row).not.toBeNull()
    expect(row.children).toHaveLength(0)
  })

  it('footnote uses mt-1 text-xs and the accent', () => {
    render(<TierHeroCard {...base} footnote="2025: 12" />)
    expect(screen.getByText('2025: 12').className).toBe('mt-1 text-xs text-blue-200')
  })
})
