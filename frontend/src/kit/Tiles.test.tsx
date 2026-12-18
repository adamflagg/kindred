import { fireEvent, render, screen } from '@testing-library/react'
import { Clock } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'

import { StatTile } from './Tiles'

function root(container: HTMLElement): HTMLElement {
  return container.firstElementChild as HTMLElement
}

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
