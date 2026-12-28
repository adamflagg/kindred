/**
 * TDD Tests for MetricCard component onClick functionality.
 *
 * Tests are written FIRST before implementation (TDD).
 * This component displays a metric card with optional click-to-drilldown.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MetricCard } from './MetricCard'

describe('MetricCard onClick functionality', () => {
  describe('rendering without onClick', () => {
    it('should render normally without onClick prop', () => {
      render(<MetricCard title="Total Enrolled" value={150} subtitle="Active enrollments" />)

      expect(screen.getByText('Total Enrolled')).toBeInTheDocument()
      expect(screen.getByText('150')).toBeInTheDocument()
      expect(screen.getByText('Active enrollments')).toBeInTheDocument()
    })
  })

  describe('click behavior', () => {
    it('should call onClick when card is clicked', () => {
      const handleClick = vi.fn()
      render(<MetricCard title="Total Enrolled" value={150} onClick={handleClick} />)

      const card = screen.getByText('Total Enrolled').closest('div')
      fireEvent.click(card!)

      expect(handleClick).toHaveBeenCalledTimes(1)
    })

    it('should not trigger onClick when onClick is not provided', () => {
      // This verifies that the click handler is only set when onClick prop exists
      render(<MetricCard title="Total Enrolled" value={150} />)

      const card = screen.getByText('Total Enrolled').closest('div')
      // Clicking should not throw
      expect(() => fireEvent.click(card!)).not.toThrow()
    })
  })

  describe('keyboard accessibility', () => {
    it('should respond to Enter key when onClick is provided', () => {
      const handleClick = vi.fn()
      render(<MetricCard title="Total Enrolled" value={150} onClick={handleClick} />)

      const card = screen.getByText('Total Enrolled').closest('div')
      fireEvent.keyDown(card!, { key: 'Enter', code: 'Enter' })

      expect(handleClick).toHaveBeenCalledTimes(1)
    })

    it('should respond to Space key when onClick is provided', () => {
      const handleClick = vi.fn()
      render(<MetricCard title="Total Enrolled" value={150} onClick={handleClick} />)

      const card = screen.getByText('Total Enrolled').closest('div')
      fireEvent.keyDown(card!, { key: ' ', code: 'Space' })

      expect(handleClick).toHaveBeenCalledTimes(1)
    })

    it('should not respond to Enter key when onClick is not provided', () => {
      render(<MetricCard title="Total Enrolled" value={150} />)

      const card = screen.getByText('Total Enrolled').closest('div')
      // Should not throw when pressing Enter without onClick
      expect(() => fireEvent.keyDown(card!, { key: 'Enter', code: 'Enter' })).not.toThrow()
    })

    it('should have tabIndex when onClick is provided', () => {
      const handleClick = vi.fn()
      render(<MetricCard title="Total Enrolled" value={150} onClick={handleClick} />)

      const card = screen.getByText('Total Enrolled').closest('div')
      expect(card).toHaveAttribute('tabIndex', '0')
    })

    it('should not have tabIndex when onClick is not provided', () => {
      render(<MetricCard title="Total Enrolled" value={150} />)

      const card = screen.getByText('Total Enrolled').closest('div')
      expect(card).not.toHaveAttribute('tabIndex', '0')
    })

    it('should have role="button" when onClick is provided', () => {
      const handleClick = vi.fn()
      render(<MetricCard title="Total Enrolled" value={150} onClick={handleClick} />)

      const card = screen.getByText('Total Enrolled').closest('div')
      expect(card).toHaveAttribute('role', 'button')
    })

    it('should not have role="button" when onClick is not provided', () => {
      render(<MetricCard title="Total Enrolled" value={150} />)

      const card = screen.getByText('Total Enrolled').closest('div')
      expect(card).not.toHaveAttribute('role', 'button')
    })
  })

  // The app-wide delta tokens (#3207 PR 8; rulings #16, #17, 2026-10-15): good is forest, bad the kit's
  // red, and 'neutral' (New Campers) folds into grey.
  describe('sentiment prop', () => {
    it.each([
      {
        sentiment: undefined,
        value: 150,
        compareValue: 140,
        pattern: /\+10/,
        expectedClass: 'text-forest-700',
        desc: 'default up=forest',
      },
      {
        sentiment: 'default' as const,
        value: 150,
        compareValue: 140,
        pattern: /\+10/,
        expectedClass: 'text-forest-700',
        desc: 'explicit default up=forest',
      },
      {
        sentiment: 'inverse' as const,
        value: 20,
        compareValue: 15,
        pattern: /\+5/,
        expectedClass: 'text-red-700',
        arrow: 'lucide-trending-up',
        desc: 'inverse up=red',
      },
      {
        sentiment: 'inverse' as const,
        value: 10,
        compareValue: 15,
        pattern: /\u22125/,
        expectedClass: 'text-forest-700',
        arrow: 'lucide-trending-down',
        desc: 'inverse down=forest',
      },
      {
        sentiment: 'neutral' as const,
        value: 50,
        compareValue: 40,
        pattern: /\+10/,
        expectedClass: 'text-muted-foreground',
        desc: 'neutral up=grey',
      },
      {
        sentiment: 'neutral' as const,
        value: 30,
        compareValue: 40,
        pattern: /\u221210/,
        expectedClass: 'text-muted-foreground',
        desc: 'neutral down=grey',
      },
    ])('$desc', ({ sentiment, value, compareValue, pattern, expectedClass, arrow }) => {
      render(
        <MetricCard
          title="Test"
          value={value}
          compareValue={compareValue}
          compareYear={2025}
          sentiment={sentiment}
        />
      )

      const trendSpan = screen.getByText(pattern).closest('span')
      expect(trendSpan).toHaveClass(expectedClass)
      // The arrow always points the way the number moved; only the colour says whether that is good news
      if (arrow) expect(trendSpan?.querySelector('svg')).toHaveClass(arrow)
    })

    // Decision 16 (2026-10-14): a waitlist change is neither good nor bad news, so it reads
    // in grey. 'muted' is its own value ('neutral', New Campers, is grey too since ruling #17).
    it.each([
      { value: 70, compareValue: 58, pattern: /\+12 vs 2025/, desc: 'muted up' },
      { value: 50, compareValue: 58, pattern: /\u22128 vs 2025/, desc: 'muted down' },
      { value: 58, compareValue: 58, pattern: /0 vs 2025/, desc: 'muted unchanged' },
    ])('$desc is grey, never green, red or blue', ({ value, compareValue, pattern }) => {
      render(
        <MetricCard
          title="Total Waitlisted"
          value={value}
          compareValue={compareValue}
          compareYear={2025}
          sentiment="muted"
        />
      )

      const trendSpan = screen.getByText(pattern).closest('span')
      expect(trendSpan).toHaveClass('text-muted-foreground')
      expect(trendSpan?.className).not.toMatch(/emerald|forest-|red-|blue-/)
      // The arrow still says which way it moved.
      expect(trendSpan?.querySelector('svg')).not.toBeNull()
    })
  })

  describe('existing functionality preserved', () => {
    it('should still display trend indicators when provided', () => {
      render(<MetricCard title="Total Enrolled" value={150} trend="up" trendValue="+15%" />)

      expect(screen.getByText('+15%')).toBeInTheDocument()
    })

    it('should still auto-calculate delta when compareValue is provided', () => {
      render(
        <MetricCard title="Total Enrolled" value={150} compareValue={140} compareYear={2025} />
      )

      expect(screen.getByText('+10 vs 2025')).toBeInTheDocument()
    })

    it('should work with onClick and trend indicators together', () => {
      const handleClick = vi.fn()
      render(
        <MetricCard
          title="Total Enrolled"
          value={150}
          trend="up"
          trendValue="+15%"
          onClick={handleClick}
        />
      )

      expect(screen.getByText('+15%')).toBeInTheDocument()

      const card = screen.getByText('Total Enrolled').closest('div')
      fireEvent.click(card!)
      expect(handleClick).toHaveBeenCalledTimes(1)
    })
  })

  describe('number formatting (decision 43, #3207)', () => {
    it('shows a numeric value with thousands separators', () => {
      render(<MetricCard title="Total Enrolled" value={1120} />)
      expect(screen.getByText('1,120')).toBeInTheDocument()
    })

    it('writes a fall with the true minus sign and separators', () => {
      render(
        <MetricCard title="Total Enrolled" value={1120} compareValue={2370} compareYear={2025} />
      )
      expect(screen.getByText('\u22121,250 vs 2025')).toBeInTheDocument()
    })

    it('writes a rise with a plus and separators', () => {
      render(
        <MetricCard title="Total Enrolled" value={2370} compareValue={1120} compareYear={2025} />
      )
      expect(screen.getByText('+1,250 vs 2025')).toBeInTheDocument()
    })

    it('passes a pre-formatted string value through', () => {
      render(<MetricCard title="Retention" value="58.3%" />)
      expect(screen.getByText('58.3%')).toBeInTheDocument()
    })
  })

  describe('numbered note (decision 11)', () => {
    it('marks the title with its note number, with no hover text', () => {
      render(<MetricCard title="Total Cancelled" value={120} note={1} />)
      const mark = screen.getByText('1', { selector: 'sup' })
      expect(mark).toBeInTheDocument()
      expect(mark).not.toHaveAttribute('title')
    })

    it('shows no mark without a note', () => {
      const { container } = render(<MetricCard title="Total Cancelled" value={120} />)
      expect(container.querySelector('sup')).toBeNull()
    })
  })
})

describe('MetricCard badge and detail slots (#3207 PR 11)', () => {
  it('shows a badge in place of the trend chip', () => {
    render(
      <MetricCard
        title="Overall Retention Rate"
        value="54.5%"
        trend="up"
        trendValue="Good"
        badge={<span>▲ +2.1 pts</span>}
      />
    )
    expect(screen.getByText('▲ +2.1 pts')).toBeInTheDocument()
    expect(screen.queryByText('Good')).not.toBeInTheDocument()
  })

  it('shows a detail line under the subtitle', () => {
    render(
      <MetricCard
        title="Returned to 2026"
        value={1308}
        subtitle="54.5% retention so far"
        detail="2025 had 1,179 by this day of 2025 (+129)"
      />
    )
    expect(screen.getByText('2025 had 1,179 by this day of 2025 (+129)')).toBeInTheDocument()
  })
})
