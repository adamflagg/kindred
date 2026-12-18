import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { ChartTooltipCard } from './ChartTooltipCard'

describe('ChartTooltipCard', () => {
  it('card draws the Recharts tooltip card as today', () => {
    const { container } = render(
      <ChartTooltipCard>
        <p>Session A</p>
      </ChartTooltipCard>
    )
    const card = container.firstElementChild as HTMLElement
    expect(card.tagName).toBe('DIV')
    expect(card.className).toBe('bg-card border-border rounded-lg border p-3 shadow-lg')
    expect(card.getAttribute('style')).toBeNull()
    expect(card.hasAttribute('data-tooltip')).toBe(false)
    expect(card.innerHTML).toBe('<p>Session A</p>')
  })

  it('popover draws the sankey link card as today', () => {
    const { container } = render(<ChartTooltipCard variant="popover">x</ChartTooltipCard>)
    const card = container.firstElementChild as HTMLElement
    expect(card.className).toBe(
      'bg-popover text-popover-foreground rounded-md border px-3 py-2 text-sm shadow-md'
    )
  })

  it('cursor draws the heatmap cell card with its tag and placement', () => {
    const { container } = render(
      <ChartTooltipCard
        variant="cursor"
        tooltip="bunk-cell"
        style={{ position: 'fixed', top: '12px', left: '34px' }}
      >
        x
      </ChartTooltipCard>
    )
    const card = container.firstElementChild as HTMLElement
    expect(card.className).toBe(
      'bg-popover pointer-events-none fixed z-[100] max-w-[260px] min-w-[180px] rounded-lg border p-3 shadow-lg'
    )
    expect(card.getAttribute('data-tooltip')).toBe('bunk-cell')
    expect(card.getAttribute('style')).toBe('position: fixed; top: 12px; left: 34px;')
  })
})
