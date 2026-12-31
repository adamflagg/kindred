/**
 * The change figure on Retention's breakdowns (#3207 PR 11, rulings #86, #91): one cell, one header
 * and one legend for every chart and table that compares with last year.
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { RetentionChange, RetentionCompareHeader } from './RetentionChange'
import { describeRowChange, retentionCompareView } from '../../utils/retentionCompare'
import type { RetentionBasis } from '../../utils/retentionCompare'

const liveBasis: RetentionBasis = {
  live: true,
  label: 'vs same point last year',
  text: '',
  notes: [{ n: 1, text: '' }],
}
const finalBasis: RetentionBasis = {
  live: false,
  label: "vs last year's final",
  text: '',
  notes: [{ n: 1, text: '' }],
}
const live = retentionCompareView(liveBasis, 2026)
const final = retentionCompareView(finalBasis, 2026)

describe('retentionCompareView', () => {
  // PM-9 = A: no chart names last year as a series any more, so the view carries only last year's words
  // (the tooltip's "+6.3 pts vs 2025 at this registration day").
  it("names last year's basis while live and after", () => {
    expect(live).toMatchObject({
      live: true,
      noteN: 1,
      priorLegend: '2025 at this registration day',
    })
    expect(final).toMatchObject({ live: false, priorLegend: '2025 final' })
    expect(live).not.toHaveProperty('nowLegend')
  })
})

describe('RetentionChange', () => {
  it('reads a change in points with its arrow, in the delta ink', () => {
    render(<RetentionChange rate={0.64} priorRate={0.618} baseCount={500} />)
    const cell = screen.getByText('▲ +2.2 pts')
    expect(cell.className).toMatch(/text-forest-700/)
  })

  it('a change that rounds to 0.0 reads grey, with no arrow', () => {
    render(<RetentionChange rate={0.6663} priorRate={0.666} baseCount={1200} />)
    const cell = screen.getByText('0.0 pts')
    expect(cell.className).toMatch(/text-muted-foreground/)
    expect(cell.className).not.toMatch(/text-forest-700|text-red-700/)
  })

  it('a fall reads red with the true minus', () => {
    render(<RetentionChange rate={0.53} priorRate={0.548} baseCount={150} />)
    expect(screen.getByText('▼ −1.8 pts').className).toMatch(/text-red-700/)
  })

  it('shows a small row muted, never hidden (#91)', () => {
    render(<RetentionChange rate={0.563} priorRate={0.5} baseCount={16} />)
    const cell = screen.getByText('+6.3 pts')
    expect(cell.className).toMatch(/text-muted-foreground/)
    expect(screen.queryByText(/too few/)).not.toBeInTheDocument()
  })

  it('adds the count only where the row shows its base nowhere', () => {
    render(<RetentionChange rate={0.563} priorRate={0.5} baseCount={16} showCount />)
    expect(screen.getByText('+6.3 pts · 16 campers')).toBeInTheDocument()
  })

  it('drops the unit on a narrow chart face', () => {
    const { rerender } = render(
      <RetentionChange rate={0.64} priorRate={0.618} baseCount={500} compact />
    )
    expect(screen.getByText('▲ +2.2')).toBeInTheDocument()
    rerender(<RetentionChange rate={0.563} priorRate={0.5} baseCount={16} compact showCount />)
    expect(screen.getByText('+6.3 · 16')).toBeInTheDocument()
  })

  it('breaks on a narrow chart face only between the change and its count', () => {
    const { container, rerender } = render(
      <RetentionChange rate={0.563} priorRate={0.5} baseCount={16} compact showCount />
    )
    expect(container.textContent).toBe('+6.3 ·\u00a016')
    rerender(<RetentionChange rate={0.64} priorRate={0.618} baseCount={500} compact />)
    expect(container.textContent).toBe('▲\u00a0+2.2')
  })

  // "+30.0 · 12" without its spaces reads as one number
  it('closes up the arrow on a very narrow chart face, never a change and its count', () => {
    const { rerender } = render(
      <RetentionChange rate={0.64} priorRate={0.618} baseCount={500} compact />
    )
    expect(screen.getByText('▲ +2.2').className).toMatch(/word-spacing/)
    rerender(<RetentionChange rate={0.563} priorRate={0.5} baseCount={16} compact showCount />)
    expect(screen.getByText('+6.3 · 16').className).not.toMatch(/word-spacing/)
    rerender(<RetentionChange rate={0.64} priorRate={0.618} baseCount={500} />)
    expect(screen.getByText('▲ +2.2 pts').className).not.toMatch(/word-spacing/)
    // Nor in a group big enough for an arrow, should a chart show its count
    rerender(<RetentionChange rate={0.8} priorRate={0.5} baseCount={40} compact showCount />)
    expect(screen.getByText('▲ +30.0 · 40').className).not.toMatch(/word-spacing/)
  })

  it('reads a dash for a row last year did not have', () => {
    render(<RetentionChange rate={0.6} priorRate={null} baseCount={40} />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })
})

describe('describeRowChange (the tooltip words)', () => {
  it('says what the change is against', () => {
    expect(describeRowChange(0.563, 0.5, live)).toBe('+6.3 pts vs 2025 at this registration day')
    expect(describeRowChange(0.563, 0.5, final)).toBe('+6.3 pts vs 2025 final')
    expect(describeRowChange(0.563, null, final)).toBe('2025 had no such row')
  })
})

describe('header and legend', () => {
  it('heads the change with its basis and note mark', () => {
    const { container } = render(<RetentionCompareHeader compare={live} />)
    expect(container).toHaveTextContent('Change vs same point last year1')
  })

  it("after registration heads it vs last year's final", () => {
    const { container } = render(<RetentionCompareHeader compare={final} />)
    expect(container).toHaveTextContent("Change vs last year's final1")
  })
})
