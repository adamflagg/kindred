/**
 * TDD Tests for VerticalBarChart component.
 *
 * Tests written FIRST before implementation (TDD).
 * Generic single-bar-per-column CSS chart.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

import type { VerticalBarItem } from './VerticalBarChart'
import { VerticalBarChart } from './VerticalBarChart'
import { NOT_IN_SHORT_FIGURES } from './chartLook'
import { CssVerticalRetentionBarChart } from '../../components/metrics/CssVerticalRetentionBarChart'

// ---------------------------------------------------------------------------
// Test data
// ---------------------------------------------------------------------------
const sampleData: VerticalBarItem[] = [
  { name: 'Alpha', value: 40 },
  { name: 'Beta', value: 70 },
  { name: 'Gamma', value: 100 },
]

const singleItem: VerticalBarItem[] = [{ name: 'Solo', value: 50 }]

// ---------------------------------------------------------------------------
// Every column stays over its own name
// ---------------------------------------------------------------------------
describe('VerticalBarChart column widths', () => {
  // A flex item is never narrower than its content unless told so: a wide label pushed the bars out of the names'
  // equal columns, and on out of the card (Retention with All Summer picked).
  const many = Array.from({ length: 14 }, (_, i) => ({ name: `Bar ${i + 1}`, value: i + 1 }))
  const column = (el: HTMLElement) => el.closest<HTMLElement>('.h-full')

  it.each([
    ['plain', undefined],
    ['clickable', vi.fn()],
  ])('lets a %s column be narrower than its label', (_kind, onBarClick) => {
    render(
      <VerticalBarChart
        data={many}
        labelFormat={(d) => `rate of ${d.name}`}
        onBarClick={onBarClick}
      />
    )
    for (const { name } of many)
      expect(column(screen.getByText(`rate of ${name}`))).toHaveClass('min-w-0', 'flex-1')
    // And the row of bars narrower than all its labels together
    expect(column(screen.getByText('rate of Bar 1'))?.parentElement).toHaveClass('min-w-0')
  })
})

// ---------------------------------------------------------------------------
// The figures over a bar fit its column (question 334: the session charts stay side by side)
// ---------------------------------------------------------------------------
describe('VerticalBarChart figures over the bars', () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ name: `Bar ${i + 1}`, value: 100 - i }))
  const show = (props = {}) =>
    render(
      <VerticalBarChart
        data={many}
        yAxisMax={100}
        labelFormat={(d) => `rate of ${d.name}`}
        renderSubLabel={(d) => <span>{`change of ${d.name}`}</span>}
        {...props}
      />
    )
  const figures = (name: string) => screen.getByText(`rate of ${name}`)

  // jsdom draws nothing, so these hold the rules; the widths were measured in a browser
  it('may wrap, inside a box as wide as the column', () => {
    show()
    const box = figures('Bar 1').parentElement
    expect(box).toHaveClass('@container', 'self-stretch')
    // The column's own padding (dense: 1 + half the gap of 2) is taken back
    expect(box).toHaveStyle({ marginLeft: '-2px', marginRight: '-2px' })
    expect(box?.innerHTML).not.toContain('whitespace-nowrap')
  })

  it('get smaller in a narrow column and are turned only where the short ones no longer fit', () => {
    show()
    expect(figures('Bar 1')).toHaveClass(
      '@max-[42px]:text-[10.5px]',
      '@min-[27px]:@max-[33px]:text-[11px]',
      '@max-[27px]:[writing-mode:vertical-lr]'
    )
    expect(figures('Bar 1').className).not.toContain('@max-[33px]:[writing-mode')
    // Turned half round, an arrow up would point down
    expect(figures('Bar 1').outerHTML).not.toContain('rotate')
  })

  // Owner, 2026-12-31 (question 334, A): upright and shorter; the axis keeps its % signs
  it('lose their % sign between the two widths, and nothing else', () => {
    const { container } = show({
      labelFormat: (d: VerticalBarItem) => `${d.value.toFixed(1)}%`,
      yAxisTicks: [0, 50, 100],
      yAxisFormat: (t: number) => `${t}%`,
    })
    const first = screen.getByText('change of Bar 1').closest('.text-center')
    expect(first).toHaveTextContent('100.0%change of Bar 1')
    const hidden = [...container.querySelectorAll(`[class="${NOT_IN_SHORT_FIGURES}"]`)]
    expect(hidden.map((el) => el.textContent)).toEqual(many.map(() => '%'))
    expect(screen.getByText('50%')).toBeInTheDocument()
  })

  it('keep a % sign that has more words after it', () => {
    show({ labelFormat: (d: VerticalBarItem) => `50.0% (${d.value}/200)` })
    expect(screen.getByText('50.0% (100/200)')).toBeInTheDocument()
  })

  it('never press a bar flat: a bar keeps the height of its value', () => {
    show()
    const bar = figures('Bar 1').parentElement?.nextElementSibling
    expect(bar).toHaveClass('shrink-0')
  })

  it('have their own room over the tallest bar with angled names, and the bars stay as tall', () => {
    const height = (el: Element | null | undefined) => parseFloat((el as HTMLElement).style.height)
    const read = () => {
      const box = figures('Bar 1').parentElement
      return {
        bar: height(box?.nextElementSibling),
        row: height(box?.parentElement?.parentElement),
      }
    }
    const { unmount } = show({ rotateLabels: true, height: 300 })
    // 300 less the names' 72 and the 16 every chart keeps free
    expect(read()).toEqual({ bar: 212, row: 212 + 44 })
    unmount()
    show({ height: 300 })
    expect(read()).toEqual({ bar: 250, row: 266 })
  })
})

// ---------------------------------------------------------------------------
// Rendering basics
// ---------------------------------------------------------------------------
describe('VerticalBarChart rendering', () => {
  it('should render the title when provided', () => {
    render(<VerticalBarChart data={sampleData} title="My Chart" />)
    expect(screen.getByText('My Chart')).toBeInTheDocument()
  })

  it('should render without a title when not provided', () => {
    const { container } = render(<VerticalBarChart data={sampleData} />)
    const headings = container.querySelectorAll<HTMLElement>('h3')
    expect(headings.length).toBe(0)
  })

  it('should apply custom className', () => {
    const { container } = render(<VerticalBarChart data={sampleData} className="my-custom" />)
    expect(container.querySelector('.my-custom')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Empty state
// ---------------------------------------------------------------------------
describe('VerticalBarChart empty state', () => {
  it('should show "No data available" when data is empty', () => {
    render(<VerticalBarChart data={[]} />)
    expect(screen.getByText('No data available')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Bar rendering
// ---------------------------------------------------------------------------
describe('VerticalBarChart bar rendering', () => {
  it('should render one column per data item', () => {
    const { container } = render(<VerticalBarChart data={sampleData} />)
    // Each column is a flex-col child of the bars area
    const bars = container.querySelectorAll<HTMLElement>('.flex-col.items-center')
    expect(bars.length).toBe(sampleData.length)
  })

  it('should apply custom color from colorFn', () => {
    const colorFn = (item: VerticalBarItem) => (item.value > 50 ? 'red' : 'green')
    const { container } = render(<VerticalBarChart data={sampleData} colorFn={colorFn} />)
    const bars = container.querySelectorAll<HTMLElement>('.rounded-t')
    // Alpha: 40 => green, Beta: 70 => red, Gamma: 100 => red
    expect(bars[0]!.style.backgroundColor).toBe('green')
    expect(bars[1]!.style.backgroundColor).toBe('red')
    expect(bars[2]!.style.backgroundColor).toBe('red')
  })

  it('should set minHeight 4px for non-zero values', () => {
    const { container } = render(<VerticalBarChart data={singleItem} />)
    const bar = container.querySelector('.rounded-t') as HTMLElement
    expect(bar.style.minHeight).toBe('4px')
  })

  it('should set minHeight 0px for zero-value items', () => {
    const zeroData: VerticalBarItem[] = [{ name: 'Zero', value: 0 }]
    const { container } = render(<VerticalBarChart data={zeroData} />)
    const bar = container.querySelector('.rounded-t') as HTMLElement
    expect(bar.style.minHeight).toBe('0px')
  })
})

// ---------------------------------------------------------------------------
// Y-axis
// ---------------------------------------------------------------------------
describe('VerticalBarChart Y-axis', () => {
  it('should use fixed yAxisTicks when provided', () => {
    render(
      <VerticalBarChart
        data={sampleData}
        yAxisTicks={[0, 25, 50, 75, 100]}
        yAxisFormat={(t) => `${t}%`}
      />
    )
    expect(screen.getByText('0%')).toBeInTheDocument()
    expect(screen.getByText('50%')).toBeInTheDocument()
    expect(screen.getByText('100%')).toBeInTheDocument()
  })

  it('should auto-compute ticks via getNiceTicks when yAxisTicks not provided', () => {
    // Data max is 100, so getNiceTicks(100) should produce ticks including 0
    render(<VerticalBarChart data={sampleData} />)
    expect(screen.getByText('0')).toBeInTheDocument()
  })

  it('should use yAxisMax when provided to scale bars', () => {
    // With yAxisMax=200, a value of 100 should be at half the drawing height
    render(
      <VerticalBarChart
        data={[{ name: 'A', value: 100 }]}
        yAxisMax={200}
        yAxisTicks={[0, 100, 200]}
      />
    )
    expect(screen.getByText('200')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// X-axis labels
// ---------------------------------------------------------------------------
describe('VerticalBarChart X-axis', () => {
  it('should render X-axis labels from data names', () => {
    render(<VerticalBarChart data={sampleData} />)
    expect(screen.getByText('Alpha')).toBeInTheDocument()
    expect(screen.getByText('Beta')).toBeInTheDocument()
    expect(screen.getByText('Gamma')).toBeInTheDocument()
  })

  it('should rotate labels when rotateLabels is true', () => {
    const { container } = render(<VerticalBarChart data={sampleData} rotateLabels />)
    // Rotated mode sets height: 72px on the x-axis container
    const xAxisWrapper = container.querySelector('[style*="height: 72px"]')
    expect(xAxisWrapper).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Labels above bars
// ---------------------------------------------------------------------------
describe('VerticalBarChart label format', () => {
  it('should show value as default label above each bar', () => {
    // Use a value unlikely to appear in auto-computed Y-axis ticks
    const data: VerticalBarItem[] = [{ name: 'Item', value: 37 }]
    render(<VerticalBarChart data={data} />)
    // Default label: String(value)
    expect(screen.getByText('37')).toBeInTheDocument()
  })

  it('should use custom labelFormat when provided', () => {
    const { container } = render(
      <VerticalBarChart data={singleItem} labelFormat={(item) => `${item.value}%`} />
    )
    expect(container).toHaveTextContent('50%')
  })
})

// ---------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------
describe('VerticalBarChart tooltip', () => {
  it('should not render tooltip content initially', () => {
    render(
      <VerticalBarChart
        data={sampleData}
        renderTooltip={(item) => <span data-testid="tt">{item.name}</span>}
      />
    )
    expect(screen.queryByTestId('tt')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Click handling
// ---------------------------------------------------------------------------
describe('VerticalBarChart click handling', () => {
  it('should add cursor-pointer class when onBarClick is provided', () => {
    const onClick = vi.fn()
    const { container } = render(<VerticalBarChart data={singleItem} onBarClick={onClick} />)
    const column = container.querySelector('.cursor-pointer')
    expect(column).toBeInTheDocument()
  })

  it('should not have cursor-pointer when onBarClick is not provided', () => {
    const { container } = render(<VerticalBarChart data={singleItem} />)
    const column = container.querySelector('.cursor-pointer')
    expect(column).toBeNull()
  })

  it('should call onBarClick with the correct item when a column is clicked', () => {
    const onClick = vi.fn()
    const { container } = render(<VerticalBarChart data={singleItem} onBarClick={onClick} />)
    const column = container.querySelector('.cursor-pointer') as HTMLElement
    fireEvent.click(column)
    expect(onClick).toHaveBeenCalledWith(singleItem[0])
  })
})

// ---------------------------------------------------------------------------
// Column sizing integration
// ---------------------------------------------------------------------------
describe('VerticalBarChart column sizing', () => {
  it('should apply maxWidth to columns in sparse mode (<=4 items)', () => {
    const sparseData: VerticalBarItem[] = [
      { name: 'A', value: 10 },
      { name: 'B', value: 20 },
      { name: 'C', value: 15 },
    ]
    const { container } = render(<VerticalBarChart data={sparseData} />)
    // Scope to bars area (border-l) to exclude x-axis labels
    const barsArea = container.querySelector('.border-l') as HTMLElement
    const columns = barsArea.querySelectorAll<HTMLElement>(':scope > [style*="max-width: 120px"]')
    expect(columns.length).toBe(sparseData.length)
  })

  it.each([
    { label: 'sparse', count: 2 },
    { label: 'normal', count: 6 },
    { label: 'dense', count: 12 },
  ])('should have no flex gap in $label mode', ({ count }) => {
    const data: VerticalBarItem[] = Array.from({ length: count }, (_, i) => ({
      name: `Item ${i}`,
      value: 10 + i,
    }))
    const { container } = render(<VerticalBarChart data={data} />)
    const barsArea = container.querySelector('.border-l') as HTMLElement
    expect(barsArea.style.gap).toBe('')
  })

  it('should not apply maxWidth in normal mode (5-9 items)', () => {
    const normalData: VerticalBarItem[] = Array.from({ length: 6 }, (_, i) => ({
      name: `Item ${i}`,
      value: 10 + i,
    }))
    const { container } = render(<VerticalBarChart data={normalData} />)
    const columnsWithMaxWidth = container.querySelectorAll<HTMLElement>(
      '[style*="max-width: 120px"]'
    )
    expect(columnsWithMaxWidth.length).toBe(0)
  })

  it('should not render ColumnHoverOverlay in sparse mode', () => {
    const sparseData: VerticalBarItem[] = [
      { name: 'A', value: 10 },
      { name: 'B', value: 20 },
    ]
    const { container } = render(<VerticalBarChart data={sparseData} />)
    // ColumnHoverOverlay uses bg-foreground/[0.06] — should not be present in sparse
    const overlay = container.querySelector('.bg-foreground\\/\\[0\\.06\\]')
    expect(overlay).toBeNull()
  })

  it('should highlight column on hover in sparse mode', () => {
    const sparseData: VerticalBarItem[] = [
      { name: 'A', value: 10 },
      { name: 'B', value: 20 },
    ]
    const { container } = render(<VerticalBarChart data={sparseData} />)
    const barsArea = container.querySelector('.border-l') as HTMLElement
    const columns = barsArea.querySelectorAll(':scope > [style*="max-width"]')
    fireEvent.mouseEnter(columns[0]!)
    expect(columns[0]!.className).toContain('bg-foreground/[0.06]')
    expect(columns[1]!.className).not.toContain('bg-foreground/[0.06]')
  })
})

// ---------------------------------------------------------------------------
// Bar width percent
// ---------------------------------------------------------------------------
describe('VerticalBarChart barWidthPercent', () => {
  it('should set bar width style when barWidthPercent is provided', () => {
    const { container } = render(<VerticalBarChart data={singleItem} barWidthPercent={60} />)
    const bar = container.querySelector('.rounded-t') as HTMLElement
    expect(bar.style.width).toBe('60%')
  })

  it('should apply barWidthPercent to all bars', () => {
    const { container } = render(<VerticalBarChart data={sampleData} barWidthPercent={55} />)
    const bars = container.querySelectorAll<HTMLElement>('.rounded-t')
    expect(bars.length).toBe(sampleData.length)
    for (const bar of bars) {
      expect(bar.style.width).toBe('55%')
    }
  })
})

// ---------------------------------------------------------------------------
// Extra fields pass-through
// ---------------------------------------------------------------------------
describe('VerticalBarChart extra fields', () => {
  it('should allow extra fields on VerticalBarItem for tooltip access', () => {
    const dataWithExtras: VerticalBarItem[] = [
      { name: 'Test', value: 80, retentionRate: 0.8, baseCount: 100 },
    ]
    // Compile-time check: extra fields are allowed via index signature
    expect(dataWithExtras[0]!['retentionRate']).toBe(0.8)
    expect(dataWithExtras[0]!['baseCount']).toBe(100)
  })
})

// ---------------------------------------------------------------------------
// CssVerticalRetentionBarChart as thin wrapper
// ---------------------------------------------------------------------------
describe('CssVerticalRetentionBarChart wrapper', () => {
  it('should render title for retention chart', () => {
    const retentionData = [
      { name: 'City A', retentionRate: 0.75, baseCount: 100, returnedCount: 75 },
      { name: 'City B', retentionRate: 0.45, baseCount: 80, returnedCount: 36 },
    ]
    render(<CssVerticalRetentionBarChart data={retentionData} title="Retention Test" />)
    expect(screen.getByText('Retention Test')).toBeInTheDocument()
  })

  it('should render empty state for retention chart', () => {
    render(<CssVerticalRetentionBarChart data={[]} title="Empty Retention" />)
    expect(screen.getByText('No data available')).toBeInTheDocument()
  })

  it.each([
    { label: 'high', rate: 0.8, expectedColor: 'rgb(0, 179, 119)' },
    { label: 'medium', rate: 0.5, expectedColor: 'rgb(245, 174, 10)' },
    { label: 'low', rate: 0.3, expectedColor: 'rgb(217, 38, 68)' },
  ])('should apply correct color for $label retention rates', ({ rate, expectedColor }) => {
    const data = [{ name: 'Test', retentionRate: rate, baseCount: 100, returnedCount: rate * 100 }]
    const { container } = render(<CssVerticalRetentionBarChart data={data} title="Colors" />)
    const bar = container.querySelector('.rounded-t') as HTMLElement
    expect(bar.style.backgroundColor).toBe(expectedColor)
  })

  it('should show percentage Y-axis labels', () => {
    // Use a rate that won't produce a label matching a Y-axis tick (e.g. 65%)
    const data = [{ name: 'A', retentionRate: 0.65, baseCount: 100, returnedCount: 65 }]
    render(<CssVerticalRetentionBarChart data={data} title="Y-Axis" />)
    expect(screen.getByText('0%')).toBeInTheDocument()
    expect(screen.getByText('25%')).toBeInTheDocument()
    expect(screen.getByText('100%')).toBeInTheDocument()
  })

  it('should show rate label without counts by default', () => {
    // Use a rate that doesn't collide with Y-axis ticks (0/25/50/75/100)
    const data = [{ name: 'Test', retentionRate: 0.83, baseCount: 100, returnedCount: 83 }]
    const { container } = render(<CssVerticalRetentionBarChart data={data} title="Labels" />)
    expect(container).toHaveTextContent('83.0%')
  })

  it('should show rate label with counts when showCounts is true', () => {
    const data = [{ name: 'Test', retentionRate: 0.75, baseCount: 100, returnedCount: 75 }]
    render(<CssVerticalRetentionBarChart data={data} title="Labels" showCounts />)
    expect(screen.getByText('75.0% (75/100)')).toBeInTheDocument()
  })

  it('should call onBarClick with the original RetentionRateBarItem', () => {
    const onClick = vi.fn()
    const data = [{ name: 'Click Me', retentionRate: 0.6, baseCount: 50, returnedCount: 30 }]
    const { container } = render(
      <CssVerticalRetentionBarChart data={data} title="Click" onBarClick={onClick} />
    )
    const column = container.querySelector('.cursor-pointer') as HTMLElement
    fireEvent.click(column)
    expect(onClick).toHaveBeenCalledTimes(1)
    // The callback should receive the original RetentionRateBarItem
    const arg = onClick.mock.calls[0]![0]
    expect(arg.name).toBe('Click Me')
    expect(arg.retentionRate).toBe(0.6)
    expect(arg.baseCount).toBe(50)
    expect(arg.returnedCount).toBe(30)
  })

  it('should pass barWidthPercent through to VerticalBarChart', () => {
    const data = [
      { name: 'A', retentionRate: 0.5, baseCount: 100, returnedCount: 50 },
      { name: 'B', retentionRate: 0.7, baseCount: 80, returnedCount: 56 },
    ]
    const { container } = render(
      <CssVerticalRetentionBarChart data={data} title="Thin" barWidthPercent={60} />
    )
    const bars = container.querySelectorAll<HTMLElement>('.rounded-t')
    for (const bar of bars) {
      expect(bar.style.width).toBe('60%')
    }
  })
})

// ---------------------------------------------------------------------------
// Axis label (P-20 option B): a shorter axis text, the full name everywhere else
// ---------------------------------------------------------------------------
describe('VerticalBarChart axisLabel', () => {
  it('writes axisLabel on the axis instead of the name', () => {
    render(<VerticalBarChart data={[{ name: 'Harbor School', axisLabel: 'Harbor', value: 40 }]} />)
    expect(screen.getByText('Harbor')).toBeInTheDocument()
    expect(screen.queryByText('Harbor School')).not.toBeInTheDocument()
  })

  it('falls back to the name when there is no axisLabel', () => {
    render(<VerticalBarChart data={[{ name: 'Fairview', value: 40 }]} />)
    expect(screen.getByText('Fairview')).toBeInTheDocument()
  })
})
