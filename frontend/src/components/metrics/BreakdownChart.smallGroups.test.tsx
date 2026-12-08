import { cloneElement, type ReactElement } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BreakdownChart } from './BreakdownChart'

// Owner, 2026-12-08: on Retention's "Returning Campers by Gender" pie, every thin gender-identity slice put its
// "Label: n (p%)" text beside the slice, so the labels piled into one unreadable smush at the top of the pie.
// PM-5 = A (owner, 2026-12-08): the donut keeps its shape with no words on the slices, and a side table lists
// every group, each on its own row, with its count and percentage. Nothing is merged and nothing needs a hover.

const pieLabels: unknown[] = []
const tooltipContents: unknown[] = []

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PieChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Cell: () => null,
  Pie: ({ label }: { label?: unknown }) => {
    pieLabels.push(label)
    return <svg />
  },
  Tooltip: ({ content }: { content?: unknown }) => {
    tooltipContents.push(content)
    return null
  },
}))

// Shaped like the reproduction: two big groups, then eight groups of 1 to 4 campers (252 in all).
const genders = [
  ['Girl/woman', 123],
  ['Boy/man', 113],
  ['Non-binary', 4],
  ['Transgender girl/woman', 2],
  ['Transgender boy/man', 3],
  ['Agender', 1],
  ['Not listed above', 1],
  ['Self-described', 2],
  ['Prefer not to answer', 2],
  ['Not given', 1],
] as const
const total = genders.reduce((s, [, v]) => s + v, 0)
const data = genders.map(([name, value]) => ({
  name,
  value,
  percentage: (value / total) * 100,
  id: name,
}))

const renderGender = (onSegmentClick = vi.fn()) =>
  render(
    <BreakdownChart
      data={data}
      title="Returning Campers by Gender"
      showPercentage
      breakdownType="gender"
      onSegmentClick={onSegmentClick}
      sideTable="Gender"
    />
  )

describe('BreakdownChart side table (PM-5 = A)', () => {
  it('keeps a hover tooltip on a slice with its count and share (owner, 2026-12-08)', () => {
    tooltipContents.length = 0
    renderGender()
    expect(tooltipContents.length).toBeGreaterThan(0)
    const tip = tooltipContents[0] as ReactElement
    render(
      cloneElement(tip, {
        active: true,
        payload: [{ payload: data[0] }],
      } as object)
    )
    expect(screen.getAllByText('Girl/woman').length).toBeGreaterThan(0)
    expect(screen.getByText('48.8%', { selector: 'span' })).toBeInTheDocument()
  })

  it('draws no words on the slices', () => {
    pieLabels.length = 0
    renderGender()
    expect(pieLabels.length).toBeGreaterThan(0)
    expect(pieLabels.every((l) => l === undefined || l === false)).toBe(true)
  })

  it('lists every group on its own row with its count and percentage, in the order given', () => {
    renderGender()
    const table = screen.getByRole('table')
    const rows = within(table).getAllByRole('row')
    // header, ten groups, total
    expect(rows).toHaveLength(genders.length + 2)
    expect(within(rows[0]!).getByText('Gender')).toBeInTheDocument()
    expect(within(rows[0]!).getByText('Campers')).toBeInTheDocument()
    expect(within(rows[1]!).getByText('Girl/woman')).toBeInTheDocument()
    expect(within(rows[1]!).getByText('123')).toBeInTheDocument()
    expect(within(rows[1]!).getByText('48.8%')).toBeInTheDocument()
    expect(within(rows[4]!).getByText('Transgender girl/woman')).toBeInTheDocument()
    expect(within(rows[4]!).getByText('2')).toBeInTheDocument()
    expect(within(rows[4]!).getByText('0.8%')).toBeInTheDocument()
    expect(within(rows[10]!).getByText('Not given')).toBeInTheDocument()
    expect(within(rows[10]!).getByText('0.4%')).toBeInTheDocument()
  })

  it('closes the table with the total, and shows it in the middle of the donut', () => {
    renderGender()
    const rows = within(screen.getByRole('table')).getAllByRole('row')
    const last = rows[rows.length - 1]!
    expect(within(last).getByText('Total')).toBeInTheDocument()
    expect(within(last).getByText('252')).toBeInTheDocument()
    expect(screen.getAllByText('252')).toHaveLength(2)
    expect(screen.getByText('campers')).toBeInTheDocument()
  })

  it('puts each name on the card once: the table replaces the legend', () => {
    renderGender()
    expect(screen.getAllByText('Transgender boy/man')).toHaveLength(1)
  })

  it('opens the same drill-down from a row as from its slice, so a thin slice is still reachable', async () => {
    const onSegmentClick = vi.fn()
    renderGender(onSegmentClick)
    await userEvent.click(screen.getByRole('button', { name: 'Agender' }))
    expect(onSegmentClick).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'gender', value: 'Agender', label: 'Agender' })
    )
  })

  it('gives a group with nobody in it a row but no button, since its list would be empty', () => {
    render(
      <BreakdownChart
        data={[
          { name: 'Girl/woman', value: 3, percentage: 100 },
          { name: 'Not given', value: 0, percentage: 0 },
        ]}
        title="Returning Campers by Gender"
        breakdownType="gender"
        onSegmentClick={vi.fn()}
        sideTable="Gender"
      />
    )
    expect(screen.getByText('Not given')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Not given' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Girl/woman' })).toBeInTheDocument()
  })

  it('names what it counts when the values are not campers', () => {
    render(
      <BreakdownChart
        data={[{ name: 'Cabin', value: 12 }]}
        title="Beds"
        sideTable="Lodging"
        sideTableValue="Beds"
      />
    )
    expect(screen.getByRole('columnheader', { name: 'Beds' })).toBeInTheDocument()
    expect(screen.getByText('beds')).toBeInTheDocument()
  })

  it('gives a row no button when the chart opens no drill-down', () => {
    render(<BreakdownChart data={data} title="2025 Gender" sideTable="Gender" />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('works out a percentage the caller did not give', () => {
    render(
      <BreakdownChart
        data={[
          { name: 'Girl/woman', value: 3 },
          { name: 'Boy/man', value: 1 },
        ]}
        title="Gender"
        sideTable="Gender"
      />
    )
    expect(screen.getByText('75.0%')).toBeInTheDocument()
    expect(screen.getByText('25.0%')).toBeInTheDocument()
  })
})

describe('BreakdownChart without a side table', () => {
  it('keeps its slice labels and legend (New vs Returning, two groups)', () => {
    pieLabels.length = 0
    render(
      <BreakdownChart
        data={[
          { name: 'New', value: 40, percentage: 40 },
          { name: 'Returning', value: 60, percentage: 60 },
        ]}
        title="New vs Returning"
        showPercentage
      />
    )
    expect(typeof pieLabels[0]).toBe('function')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText('Returning')).toBeInTheDocument()
  })
})
