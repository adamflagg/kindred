/**
 * TDD Tests for VerticalStackedBarChart component.
 *
 * Tests written FIRST before implementation (TDD).
 * Generic vertical stacked bar chart using segments prop.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

import type { VerticalStackedSegment } from './VerticalStackedBarChart'
import { VerticalStackedBarChart } from './VerticalStackedBarChart'

// ---------------------------------------------------------------------------
// Test data
// ---------------------------------------------------------------------------
const segments: VerticalStackedSegment[] = [
  { key: 'female_count', label: 'Female', color: 'hsl(350, 70%, 50%)' },
  { key: 'male_count', label: 'Male', color: 'hsl(200, 70%, 50%)' },
]

const sampleData = [
  { name: 'Grade 3', total: 20, male_count: 12, female_count: 8, grade: 3 },
  { name: 'Grade 4', total: 30, male_count: 18, female_count: 12, grade: 4 },
  { name: 'Grade 5', total: 25, male_count: 10, female_count: 15, grade: 5 },
]

const singleItem = [{ name: 'Solo', total: 10, male_count: 6, female_count: 4 }]

// ---------------------------------------------------------------------------
// Rendering basics
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart rendering', () => {
  it('should render the title when provided', () => {
    render(<VerticalStackedBarChart data={sampleData} segments={segments} title="My Chart" />)
    expect(screen.getByText('My Chart')).toBeInTheDocument()
  })

  it('should render without a title when not provided', () => {
    const { container } = render(<VerticalStackedBarChart data={sampleData} segments={segments} />)
    const headings = container.querySelectorAll<HTMLElement>('h3')
    expect(headings.length).toBe(0)
  })

  it('should apply custom className', () => {
    const { container } = render(
      <VerticalStackedBarChart data={sampleData} segments={segments} className="my-custom" />
    )
    expect(container.querySelector('.my-custom')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Every column stays over its own name, every bar as tall as its number (VerticalBarChart's rule, chartUtils.ts)
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart columns', () => {
  const many = Array.from({ length: 13 }, (_, i) => ({
    name: `Grade ${i}`,
    total: 250 - i,
    male_count: 125,
    female_count: 125 - i,
  }))
  const column = (el: HTMLElement) => el.closest<HTMLElement>('.h-full')
  const px = (el: Element | null | undefined) => parseFloat((el as HTMLElement).style.height)

  it.each([
    ['plain', undefined],
    ['clickable', vi.fn()],
  ])('lets a %s column be narrower than its number', (_kind, onBarClick) => {
    render(<VerticalStackedBarChart data={many} segments={segments} onBarClick={onBarClick} />)
    // 250 is on the axis too
    for (const { total } of many.slice(1))
      expect(column(screen.getByText(String(total)))).toHaveClass('min-w-0', 'flex-1')
    expect(column(screen.getByText('249'))?.parentElement).toHaveClass('min-w-0')
  })

  it('stands each number in a box as wide as its column', () => {
    render(<VerticalStackedBarChart data={many} segments={segments} />)
    const box = screen.getByText('249').parentElement
    expect(box).toHaveClass('@container', 'self-stretch', 'shrink-0')
    expect(box).toHaveStyle({ marginLeft: '-2px', marginRight: '-2px' })
  })

  it('never presses a bar flat, and gives the number its own room over the tallest bar', () => {
    const { container, rerender } = render(
      <VerticalStackedBarChart data={many} segments={segments} height={250} />
    )
    const bar = () => container.querySelector('.rounded-t.overflow-hidden')
    const row = () => bar()?.closest('.h-full')?.parentElement
    expect(bar()).toHaveClass('shrink-0')
    // 250 less the names' 34 and the 16 every chart keeps free; a number and its gap are 24
    expect([px(bar()), px(row())]).toEqual([200, 224])
    // No number, no room for one
    rerender(<VerticalStackedBarChart data={many} segments={segments} height={250} percentMode />)
    expect([px(bar()), px(row())]).toEqual([200, 216])
  })
})

// ---------------------------------------------------------------------------
// Empty state
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart empty state', () => {
  it('should show "No data available" when data is empty', () => {
    render(<VerticalStackedBarChart data={[]} segments={segments} />)
    expect(screen.getByText('No data available')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Stacked bar rendering
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart bar rendering', () => {
  it('should render one column per data item', () => {
    const { container } = render(<VerticalStackedBarChart data={sampleData} segments={segments} />)
    // Each column container has flex-col and items-center classes
    const columns = container.querySelectorAll<HTMLElement>('.flex-col.items-center')
    expect(columns.length).toBe(sampleData.length)
  })

  it('should render segment divs with correct background colors', () => {
    const { container } = render(<VerticalStackedBarChart data={singleItem} segments={segments} />)
    // Find the stacked bar container (has flex-col and overflow-hidden and rounded-t)
    const stackedBar = container.querySelector('.rounded-t.overflow-hidden') as HTMLElement
    expect(stackedBar).not.toBeNull()
    // Should have children divs for each segment with data
    const segmentDivs = stackedBar.querySelectorAll<HTMLElement>(':scope > div')
    expect(segmentDivs.length).toBe(2) // both female_count and male_count are > 0
  })

  it('should use flex proportional sizing for segments', () => {
    const { container } = render(<VerticalStackedBarChart data={singleItem} segments={segments} />)
    const stackedBar = container.querySelector('.rounded-t.overflow-hidden') as HTMLElement
    const segmentDivs = stackedBar.querySelectorAll<HTMLElement>(':scope > div')
    // Each segment should have a flex value
    for (const div of segmentDivs) {
      expect(div.style.flex).not.toBe('')
    }
  })

  it('should skip segments with zero value', () => {
    const zeroData = [{ name: 'Test', total: 10, male_count: 10, female_count: 0 }]
    const { container } = render(<VerticalStackedBarChart data={zeroData} segments={segments} />)
    const stackedBar = container.querySelector('.rounded-t.overflow-hidden') as HTMLElement
    const segmentDivs = stackedBar.querySelectorAll<HTMLElement>(':scope > div')
    expect(segmentDivs.length).toBe(1) // only male_count > 0
  })

  it('should set minHeight 4px for non-zero total', () => {
    const { container } = render(<VerticalStackedBarChart data={singleItem} segments={segments} />)
    const stackedBar = container.querySelector('.rounded-t.overflow-hidden') as HTMLElement
    expect(stackedBar.style.minHeight).toBe('4px')
  })

  it('should set minHeight 0px for zero-total items', () => {
    const zeroData = [{ name: 'Zero', total: 0, male_count: 0, female_count: 0 }]
    const { container } = render(<VerticalStackedBarChart data={zeroData} segments={segments} />)
    const stackedBar = container.querySelector('.rounded-t.overflow-hidden') as HTMLElement
    expect(stackedBar.style.minHeight).toBe('0px')
  })
})

// ---------------------------------------------------------------------------
// Y-axis
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart Y-axis', () => {
  it('should auto-compute ticks via getNiceTicks in normal mode', () => {
    render(<VerticalStackedBarChart data={sampleData} segments={segments} />)
    // Data max total is 30, getNiceTicks should produce ticks including 0
    expect(screen.getByText('0')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Percent mode
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart percent mode', () => {
  it('should show percentage ticks in percent mode', () => {
    render(<VerticalStackedBarChart data={sampleData} segments={segments} percentMode />)
    expect(screen.getByText('0%')).toBeInTheDocument()
    expect(screen.getByText('25%')).toBeInTheDocument()
    expect(screen.getByText('50%')).toBeInTheDocument()
    expect(screen.getByText('75%')).toBeInTheDocument()
    expect(screen.getByText('100%')).toBeInTheDocument()
  })

  it('should not show total labels by default in percent mode', () => {
    const data = [{ name: 'Grade 3', total: 17, male_count: 10, female_count: 7 }]
    const { container } = render(
      <VerticalStackedBarChart data={data} segments={segments} percentMode />
    )
    // Total label (17) should NOT appear
    const labels = container.querySelectorAll<HTMLElement>('.tabular-nums')
    // The tabular-nums elements should only be Y-axis ticks, not bar labels
    let foundTotal = false
    labels.forEach((el) => {
      if (el.textContent === '17') foundTotal = true
    })
    expect(foundTotal).toBe(false)
  })

  it('should show total labels in percent mode when showTotalLabel is true', () => {
    const data = [{ name: 'Grade 3', total: 17, male_count: 10, female_count: 7 }]
    render(<VerticalStackedBarChart data={data} segments={segments} percentMode showTotalLabel />)
    expect(screen.getByText('17')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Labels above bars
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart labels', () => {
  it('should show total as default label above each bar in normal mode', () => {
    const data = [{ name: 'Item', total: 37, male_count: 20, female_count: 17 }]
    render(<VerticalStackedBarChart data={data} segments={segments} />)
    expect(screen.getByText('37')).toBeInTheDocument()
  })

  it('should use custom labelFormat when provided', () => {
    render(
      <VerticalStackedBarChart
        data={singleItem}
        segments={segments}
        labelFormat={(item) => `N=${String(item['total'])}`}
      />
    )
    expect(screen.getByText('N=10')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// X-axis labels
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart X-axis', () => {
  it('should render X-axis labels from data names', () => {
    render(<VerticalStackedBarChart data={sampleData} segments={segments} />)
    expect(screen.getByText('Grade 3')).toBeInTheDocument()
    expect(screen.getByText('Grade 4')).toBeInTheDocument()
    expect(screen.getByText('Grade 5')).toBeInTheDocument()
  })

  it('should rotate labels when rotateLabels is true', () => {
    const { container } = render(
      <VerticalStackedBarChart data={sampleData} segments={segments} rotateLabels />
    )
    const xAxisWrapper = container.querySelector('[style*="height: 72px"]')
    expect(xAxisWrapper).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Legend
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart legend', () => {
  it('should render legend with segment labels', () => {
    render(<VerticalStackedBarChart data={sampleData} segments={segments} />)
    expect(screen.getByText('Female')).toBeInTheDocument()
    expect(screen.getByText('Male')).toBeInTheDocument()
  })

  it('should not show legend entry for segments with zero values across all data items', () => {
    const threeSegments: VerticalStackedSegment[] = [
      { key: 'a', label: 'Active', color: 'green' },
      { key: 'b', label: 'Inactive', color: 'red' },
      { key: 'c', label: 'Empty', color: 'gray' },
    ]
    const data = [
      { name: 'Cat 1', total: 10, a: 7, b: 3, c: 0 },
      { name: 'Cat 2', total: 8, a: 5, b: 3, c: 0 },
    ]
    render(<VerticalStackedBarChart data={data} segments={threeSegments} />)
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(screen.getByText('Inactive')).toBeInTheDocument()
    // 'Empty' has 0 across all items — should NOT appear in legend
    expect(screen.queryByText('Empty')).not.toBeInTheDocument()
  })

  it('should show segment in legend if it has a non-zero value in any data item', () => {
    const threeSegments: VerticalStackedSegment[] = [
      { key: 'a', label: 'Active', color: 'green' },
      { key: 'b', label: 'Sparse', color: 'blue' },
    ]
    const data = [
      { name: 'Cat 1', total: 10, a: 10, b: 0 },
      { name: 'Cat 2', total: 5, a: 2, b: 3 }, // b is non-zero here
    ]
    render(<VerticalStackedBarChart data={data} segments={threeSegments} />)
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(screen.getByText('Sparse')).toBeInTheDocument() // has data in Cat 2
  })
})

// ---------------------------------------------------------------------------
// Click handling
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart click handling', () => {
  it('should add cursor-pointer class when onBarClick is provided', () => {
    const onClick = vi.fn()
    const { container } = render(
      <VerticalStackedBarChart data={singleItem} segments={segments} onBarClick={onClick} />
    )
    const column = container.querySelector('.cursor-pointer')
    expect(column).toBeInTheDocument()
  })

  it('should not have cursor-pointer when onBarClick is not provided', () => {
    const { container } = render(<VerticalStackedBarChart data={singleItem} segments={segments} />)
    const column = container.querySelector('.cursor-pointer')
    expect(column).toBeNull()
  })

  it('should call onBarClick with the item record when a column is clicked', () => {
    const onClick = vi.fn()
    const { container } = render(
      <VerticalStackedBarChart data={singleItem} segments={segments} onBarClick={onClick} />
    )
    const column = container.querySelector('.cursor-pointer') as HTMLElement
    fireEvent.click(column)
    expect(onClick).toHaveBeenCalledTimes(1)
    const arg = onClick.mock.calls[0]![0]
    expect(arg['name']).toBe('Solo')
    expect(arg['total']).toBe(10)
    expect(arg['male_count']).toBe(6)
    expect(arg['female_count']).toBe(4)
  })
})

// ---------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart tooltip', () => {
  it('should not render tooltip content initially', () => {
    render(
      <VerticalStackedBarChart
        data={sampleData}
        segments={segments}
        renderTooltip={(item) => <span data-testid="tt">{String(item['name'])}</span>}
      />
    )
    expect(screen.queryByTestId('tt')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Column sizing integration
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart column sizing', () => {
  it('should pass column sizing to x-axis in sparse mode for alignment', () => {
    const sparseData = [
      { name: 'A', total: 10, male_count: 6, female_count: 4 },
      { name: 'B', total: 15, male_count: 8, female_count: 7 },
      { name: 'C', total: 12, male_count: 5, female_count: 7 },
    ]
    const { container } = render(<VerticalStackedBarChart data={sparseData} segments={segments} />)
    // X-axis should use justify-center to match sparse bar layout
    const xAxisWrapper = container.querySelector('.border-t.justify-center')
    expect(xAxisWrapper).toBeInTheDocument()
    // X-axis labels should have maxWidth matching columns
    const xAxisLabels = xAxisWrapper?.querySelectorAll<HTMLElement>('[style*="max-width: 120px"]')
    expect(xAxisLabels?.length).toBe(3)
  })

  it('should apply maxWidth to columns in sparse mode (<=4 items)', () => {
    const sparseData = [
      { name: 'A', total: 10, male_count: 6, female_count: 4 },
      { name: 'B', total: 15, male_count: 8, female_count: 7 },
      { name: 'C', total: 12, male_count: 5, female_count: 7 },
    ]
    const { container } = render(<VerticalStackedBarChart data={sparseData} segments={segments} />)
    // Sparse mode columns (in bars area, which has border-l) should have maxWidth style
    const barsArea = container.querySelector('.border-l') as HTMLElement
    const columns = barsArea.querySelectorAll<HTMLElement>(':scope > [style*="max-width: 120px"]')
    expect(columns.length).toBe(sparseData.length)
  })

  it.each([
    { label: 'sparse', count: 2 },
    { label: 'normal', count: 6 },
    { label: 'dense', count: 12 },
  ])('should have no flex gap in $label mode', ({ count }) => {
    const data = Array.from({ length: count }, (_, i) => ({
      name: `Item ${i}`,
      total: 10 + i,
      male_count: 5 + i,
      female_count: 5,
    }))
    const { container } = render(<VerticalStackedBarChart data={data} segments={segments} />)
    const barsArea = container.querySelector('.border-l') as HTMLElement
    expect(barsArea.style.gap).toBe('')
  })

  it('should not apply maxWidth in normal mode (5-9 items)', () => {
    const normalData = Array.from({ length: 6 }, (_, i) => ({
      name: `Item ${i}`,
      total: 10 + i,
      male_count: 5 + i,
      female_count: 5,
    }))
    const { container } = render(<VerticalStackedBarChart data={normalData} segments={segments} />)
    // Normal mode should NOT have maxWidth on columns
    const columnsWithMaxWidth = container.querySelectorAll<HTMLElement>(
      '[style*="max-width: 120px"]'
    )
    expect(columnsWithMaxWidth.length).toBe(0)
  })

  it('should not render ColumnHoverOverlay in sparse mode', () => {
    const sparseData = [
      { name: 'A', total: 10, male_count: 6, female_count: 4 },
      { name: 'B', total: 15, male_count: 8, female_count: 7 },
    ]
    const { container } = render(<VerticalStackedBarChart data={sparseData} segments={segments} />)
    // ColumnHoverOverlay uses bg-foreground/[0.06] — should not be present in sparse
    const overlay = container.querySelector('.bg-foreground\\/\\[0\\.06\\]')
    expect(overlay).toBeNull()
  })

  it('should highlight column on hover in sparse mode', () => {
    const sparseData = [
      { name: 'A', total: 10, male_count: 6, female_count: 4 },
      { name: 'B', total: 15, male_count: 8, female_count: 7 },
    ]
    const { container } = render(<VerticalStackedBarChart data={sparseData} segments={segments} />)
    const barsArea = container.querySelector('.border-l') as HTMLElement
    const columns = barsArea.querySelectorAll(':scope > [style*="max-width"]')
    // Hover over first column
    fireEvent.mouseEnter(columns[0]!)
    expect(columns[0]!.className).toContain('bg-foreground/[0.06]')
    // Second column should not be highlighted
    expect(columns[1]!.className).not.toContain('bg-foreground/[0.06]')
  })
})

// ---------------------------------------------------------------------------
// Tooltip zero filtering
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart tooltip zero filtering', () => {
  it('should not show zero-value segments in default tooltip', () => {
    // Data where one segment is zero
    const dataWithZero = [{ name: 'Test', total: 10, male_count: 10, female_count: 0 }]
    const { container } = render(
      <VerticalStackedBarChart data={dataWithZero} segments={segments} />
    )
    // Trigger tooltip by hovering over a column
    const column = container.querySelector('.flex-col.items-center.justify-end')
    expect(column).not.toBeNull()
    if (!column) throw new Error('Expected a chart column for tooltip hover test')
    fireEvent.mouseEnter(column)
    fireEvent.mouseMove(column, { clientX: 100, clientY: 100 })
    // If tooltip renders, Female segment (value 0) should not be shown
    // The tooltip should only show Male (value 10)
    const tooltipLabels = container.querySelectorAll<HTMLElement>('.text-muted-foreground.text-sm')
    const labelTexts = Array.from(tooltipLabels).map((el) => el.textContent)
    // Should NOT find "Female:" with "0 (0%)" in tooltip
    const hasFemaleZero = labelTexts.some((t) => t.includes('Female:') && t.includes('0 (0%)'))
    expect(hasFemaleZero).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// maxColumnWidth prop
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart maxColumnWidth prop', () => {
  it('should constrain and center columns when maxColumnWidth is provided', () => {
    const normalData = Array.from({ length: 5 }, (_, i) => ({
      name: `Y${i}`,
      total: 10 + i,
      male_count: 6 + i,
      female_count: 4,
    }))
    const { container } = render(
      <VerticalStackedBarChart data={normalData} segments={segments} maxColumnWidth={100} />
    )
    const barsArea = container.querySelector('.border-l') as HTMLElement
    // Should have maxWidth on columns
    const columns = barsArea.querySelectorAll<HTMLElement>(':scope > [style*="max-width: 100px"]')
    expect(columns.length).toBe(5)
    // Should center columns (sparse-like behavior)
    expect(barsArea.className).toContain('justify-center')
  })

  it('should not constrain columns when maxColumnWidth is not provided', () => {
    const normalData = Array.from({ length: 5 }, (_, i) => ({
      name: `Y${i}`,
      total: 10 + i,
      male_count: 6 + i,
      female_count: 4,
    }))
    const { container } = render(<VerticalStackedBarChart data={normalData} segments={segments} />)
    const barsArea = container.querySelector('.border-l') as HTMLElement
    const columns = barsArea.querySelectorAll<HTMLElement>(':scope > [style*="max-width"]')
    // Normal mode (5 items) has no maxWidth by default
    expect(columns.length).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// No imports from GenderByGradeBreakdown or DrilldownFilter
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart is generic (no hardcoded types)', () => {
  it('should accept data with arbitrary segment keys', () => {
    const customSegments: VerticalStackedSegment[] = [
      { key: 'apples', label: 'Apples', color: 'green' },
      { key: 'oranges', label: 'Oranges', color: 'orange' },
    ]
    const customData = [
      { name: 'January', total: 100, apples: 60, oranges: 40 },
      { name: 'February', total: 80, apples: 30, oranges: 50 },
    ]
    const { container } = render(
      <VerticalStackedBarChart data={customData} segments={customSegments} />
    )
    expect(container.querySelector('.card-lodge')).toBeInTheDocument()
    expect(screen.getByText('January')).toBeInTheDocument()
    expect(screen.getByText('February')).toBeInTheDocument()
    expect(screen.getByText('Apples')).toBeInTheDocument()
    expect(screen.getByText('Oranges')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Legend spacing (rotated vs straight labels)
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart legend spacing', () => {
  it.each([
    { rotateLabels: true, expectedClass: 'mt-3', label: 'rotated labels' },
    { rotateLabels: false, expectedClass: 'mt-1', label: 'straight labels' },
  ])('uses $expectedClass on legend with $label', ({ rotateLabels, expectedClass }) => {
    render(
      <VerticalStackedBarChart data={sampleData} segments={segments} rotateLabels={rotateLabels} />
    )
    const femaleLabel = screen.getByText('Female')
    const legendWrapper = femaleLabel.closest(`.${expectedClass}`)
    expect(legendWrapper).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// #2898: a note line under the chart, and the hatched Another identity segment
// ---------------------------------------------------------------------------
describe('VerticalStackedBarChart footer and hatch (#2898)', () => {
  it('renders the footer under the chart', () => {
    render(
      <VerticalStackedBarChart
        data={sampleData}
        segments={segments}
        footer={<p>510 campers counted by the Gender field.</p>}
      />
    )
    expect(screen.getByText('510 campers counted by the Gender field.')).toBeInTheDocument()
  })

  it('hatches a segment marked hatch, in the bars and the legend', () => {
    const { container } = render(
      <VerticalStackedBarChart
        data={[{ name: 'Grade 3', total: 3, a: 2, b: 1 }]}
        segments={[
          { key: 'a', label: 'Girl/woman', color: '#d9266b' },
          { key: 'b', label: 'Another identity', color: '#8460c0', hatch: true },
        ]}
      />
    )
    const hatched = [...container.querySelectorAll<HTMLElement>('[style]')].filter((el) =>
      el.style.backgroundImage.includes('repeating-linear-gradient')
    )
    expect(hatched.length).toBe(2) // the segment and its legend swatch
  })
})
