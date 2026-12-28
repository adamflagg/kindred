/**
 * TDD Tests for PipelineBatchList component.
 *
 * Tests that the batch list:
 * - Renders a summary table with correct columns
 * - Shows status color coding (green=RESOLVED, amber=PENDING, red=DECLINED)
 * - Shows confidence color coding (red < 0.70, amber 0.70-0.84, green >= 0.85)
 * - Filter changes call onFiltersChange
 * - Click row calls onRowClick with trace ID
 * - Shows empty state when no data
 * - Renders AI reasoning excerpt truncated
 * - Shows phase 3 triggered indicator
 */

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import { PipelineBatchList } from './PipelineBatchList'
import type { PipelineSummaryItem, PipelineSummaryFilters } from './types'
import { KIT_CTL_H, KIT_FIELD_LABEL, KIT_TOOLBAR } from '../../kit/tokens'
import { aidPicker, chooseAid } from '../../test/aidPicker'
import { formatSourceField } from '../../utils/formatSourceField'

// jsdom returns 0 for getBoundingClientRect / offsetHeight / clientHeight,
// which starves @tanstack/react-virtual's viewport size and leaves it
// rendering zero rows. Stub non-zero dimensions so the virtualizer renders
// our rows in tests. The viewport reads client dimensions (virtual-core
// 3.19.6+); rows read offset dimensions.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    value: 600,
  })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    value: 1024,
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    value: 600,
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    value: 1024,
  })
  const original = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function (): DOMRect {
    const rect = original.call(this)
    // Only inflate the virtualizer's scroll parent — leave untouched rects
    // alone if they aren't zero.
    if (rect.width === 0 && rect.height === 0) {
      return {
        ...rect,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 1024,
        bottom: 600,
        width: 1024,
        height: 600,
        toJSON() {
          return {}
        },
      }
    }
    return rect
  }
})

const mockItems: PipelineSummaryItem[] = [
  {
    id: 'sum1',
    run_id: 'run-abc-123',
    trace_id: 'trace-001',
    original_request_id: 'orig-001',
    bunk_request_id: 'br-001',
    requester_cm_id: 12345,
    requester_name: 'Emma Johnson',
    target_name: 'Liam Garcia',
    source_field: 'bunk_request_form',
    session_cm_id: 1000001,
    request_type: 'BUNK_WITH',
    final_status: 'RESOLVED',
    final_confidence: 0.95,
    resolution_method: 'exact_match',
    phase3_triggered: false,
    ai_reasoning_summary: 'Clear request for named camper with exact match found in roster.',
    pre_p1_action: 'parsed',
    year: 2026,
    disposition_reason: 'exact_match',
    is_reciprocal: true,
  },
  {
    id: 'sum2',
    run_id: 'run-abc-123',
    trace_id: 'trace-002',
    original_request_id: 'orig-002',
    bunk_request_id: null,
    requester_cm_id: 12346,
    requester_name: 'Olivia Chen',
    target_name: 'Noah Williams',
    source_field: 'staff_not_bunk_with',
    session_cm_id: 1000001,
    request_type: 'NOT_BUNK_WITH',
    final_status: 'PENDING',
    final_confidence: 0.72,
    resolution_method: 'fuzzy',
    phase3_triggered: true,
    ai_reasoning_summary: 'Fuzzy match found but confidence below threshold. Multiple candidates.',
    pre_p1_action: 'parsed',
    year: 2026,
    disposition_reason: 'needs_review',
    is_reciprocal: false,
  },
  {
    id: 'sum3',
    run_id: 'run-abc-123',
    trace_id: 'trace-003',
    original_request_id: 'orig-003',
    bunk_request_id: null,
    requester_cm_id: 12347,
    requester_name: 'Tamsin Kobayashi',
    target_name: 'Unknown Person',
    source_field: 'bunk_request_form',
    session_cm_id: 1000002,
    request_type: 'BUNK_WITH',
    final_status: 'DECLINED',
    final_confidence: 0.35,
    resolution_method: '',
    phase3_triggered: false,
    ai_reasoning_summary: 'No matching camper found in any session roster.',
    pre_p1_action: 'parsed',
    year: 2026,
    disposition_reason: 'target_not_attending',
    is_reciprocal: false,
  },
]

describe('PipelineBatchList', () => {
  const defaultProps = {
    items: mockItems,
    filters: {} as PipelineSummaryFilters,
    onFiltersChange: vi.fn(),
    onRowClick: vi.fn(),
    isLoading: false,
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('Table rendering', () => {
    it('renders a table with column headers', () => {
      render(<PipelineBatchList {...defaultProps} />)

      // Check table headers exist in thead
      const thead = screen.getAllByRole('columnheader')
      const headerTexts = thead.map((th) => String(th.textContent).trim())
      expect(headerTexts).toContain('Camper')
      expect(headerTexts).toContain('Target')
      expect(headerTexts).toContain('Source')
      expect(headerTexts).toContain('Status')
      expect(headerTexts).toContain('Confidence')
      expect(headerTexts).toContain('Method')
      expect(headerTexts).toContain('P3')
    })

    it('renders a row for each summary item', () => {
      render(<PipelineBatchList {...defaultProps} />)

      expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
      expect(screen.getByText('Olivia Chen')).toBeInTheDocument()
      expect(screen.getByText('Tamsin Kobayashi')).toBeInTheDocument()
    })

    it('shows target names in rows', () => {
      render(<PipelineBatchList {...defaultProps} />)

      expect(screen.getByText('Liam Garcia')).toBeInTheDocument()
      expect(screen.getByText('Noah Williams')).toBeInTheDocument()
      expect(screen.getByText('Unknown Person')).toBeInTheDocument()
    })

    it('shows source field badges', () => {
      render(<PipelineBatchList {...defaultProps} />)

      const bunkWithBadges = screen.getAllByText('Bunk Request Form')
      // 2 table badges; the closed Source picker draws no options
      expect(bunkWithBadges.length).toBe(2)
      // 'Do NOT Share Bunk With' appears as 1 badge
      expect(screen.getAllByText('Do NOT Share Bunk With').length).toBe(1)
    })

    it('shows resolution method', () => {
      render(<PipelineBatchList {...defaultProps} />)

      // "exact_match" appears in both disposition_reason badge and resolution_method cell
      expect(screen.getAllByText('exact_match').length).toBeGreaterThanOrEqual(1)
      expect(screen.getByText('fuzzy')).toBeInTheDocument()
    })

    it('shows phase 3 triggered indicator', () => {
      render(<PipelineBatchList {...defaultProps} />)

      // Olivia Chen had phase3_triggered = true
      const yesIndicators = screen.getAllByText('Yes')
      expect(yesIndicators.length).toBeGreaterThanOrEqual(1)

      const noIndicators = screen.getAllByText('No')
      expect(noIndicators.length).toBeGreaterThanOrEqual(1)
    })

    it('shows confidence values', () => {
      render(<PipelineBatchList {...defaultProps} />)

      expect(screen.getByText('0.95')).toBeInTheDocument()
      expect(screen.getByText('0.72')).toBeInTheDocument()
      expect(screen.getByText('0.35')).toBeInTheDocument()
    })
  })

  describe('Color coding', () => {
    it('applies green styling to RESOLVED status', () => {
      render(<PipelineBatchList {...defaultProps} />)

      const resolvedBadge = screen.getByText('RESOLVED')
      expect(resolvedBadge.className).toMatch(/forest/)
    })

    it('applies amber styling to PENDING status', () => {
      render(<PipelineBatchList {...defaultProps} />)

      const pendingBadge = screen.getByText('PENDING')
      expect(pendingBadge.className).toMatch(/amber/)
    })

    it('applies red styling to DECLINED status', () => {
      render(<PipelineBatchList {...defaultProps} />)

      const declinedBadge = screen.getByText('DECLINED')
      expect(declinedBadge.className).toMatch(/bg-red/)
    })

    it('applies green styling to high confidence (>= 0.85)', () => {
      render(<PipelineBatchList {...defaultProps} />)

      const highConf = screen.getByText('0.95')
      expect(highConf.className).toMatch(/forest/)
    })

    it('applies amber styling to medium confidence (0.70-0.84)', () => {
      render(<PipelineBatchList {...defaultProps} />)

      const medConf = screen.getByText('0.72')
      expect(medConf.className).toMatch(/amber/)
    })

    it('applies red styling to low confidence (< 0.70)', () => {
      render(<PipelineBatchList {...defaultProps} />)

      const lowConf = screen.getByText('0.35')
      expect(lowConf.className).toMatch(/bg-red/)
    })
  })

  describe('Row interaction', () => {
    it('calls onRowClick with trace_id when a row is clicked', async () => {
      const user = userEvent.setup()
      render(<PipelineBatchList {...defaultProps} />)

      const row = screen.getByText('Emma Johnson').closest('[role="row"]') as HTMLElement
      await user.click(row)

      expect(defaultProps.onRowClick).toHaveBeenCalledWith('trace-001')
    })

    it('shows clickable cursor on rows', () => {
      render(<PipelineBatchList {...defaultProps} />)

      const row = screen.getByText('Emma Johnson').closest('[role="row"]') as HTMLElement
      expect(row.className).toMatch(/cursor-pointer/)
    })
  })

  describe('Filters', () => {
    it('renders status filter dropdown', () => {
      render(<PipelineBatchList {...defaultProps} />)

      const statusFilter = screen.getByLabelText(/status/i)
      expect(statusFilter).toBeInTheDocument()
    })

    it('renders source field filter dropdown', () => {
      render(<PipelineBatchList {...defaultProps} />)

      const sourceFilter = screen.getByLabelText(/source/i)
      expect(sourceFilter).toBeInTheDocument()
    })

    it('renders phase 3 filter dropdown', () => {
      render(<PipelineBatchList {...defaultProps} />)

      const p3Filter = screen.getByLabelText(/phase 3/i)
      expect(p3Filter).toBeInTheDocument()
    })

    it('is one toolbar row of 26px controls, each named by the dark field label (owner 2026-12-26)', () => {
      render(<PipelineBatchList {...defaultProps} />)

      const search = screen.getByPlaceholderText('Search names...')
      const min = screen.getByLabelText('Lowest confidence')
      const pickers = ['Status', 'Source', 'Method', 'Phase 3'].map((name) => aidPicker(name))
      for (const control of [search, min, screen.getByLabelText('Highest confidence'), ...pickers])
        expect(control).toHaveClass(KIT_CTL_H, 'bg-card')
      for (const name of ['Status', 'Source', 'Method', 'Phase 3', 'Confidence']) {
        const words = screen
          .getAllByText(name)
          .find((el) => el.closest('[data-testid="aid-toolbar"]') !== null)
        expect(words).toHaveClass(...KIT_FIELD_LABEL.split(' '))
      }
      expect(screen.getByTestId('aid-toolbar').className).toBe(KIT_TOOLBAR)
      expect(screen.getByTestId('aid-toolbar')).toContainElement(search)
    })

    it('picks a method and a Phase 3 answer, and All clears them', async () => {
      const { rerender } = render(<PipelineBatchList {...defaultProps} />)
      await chooseAid('Method', 'Exact Match')
      expect(defaultProps.onFiltersChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ resolution_method: 'exact_match' })
      )
      await chooseAid('Phase 3', 'No')
      expect(defaultProps.onFiltersChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ phase3_triggered: false })
      )
      rerender(<PipelineBatchList {...defaultProps} filters={{ phase3_triggered: false }} />)
      await chooseAid('Phase 3', 'All')
      expect(defaultProps.onFiltersChange).toHaveBeenLastCalledWith({ phase3_triggered: undefined })
    })

    it('calls onFiltersChange when status filter changes', async () => {
      render(<PipelineBatchList {...defaultProps} />)

      await chooseAid('Status', 'Resolved')

      expect(defaultProps.onFiltersChange).toHaveBeenCalledWith(
        expect.objectContaining({ final_status: 'RESOLVED' })
      )
    })

    it('calls onFiltersChange when source field filter changes', async () => {
      render(<PipelineBatchList {...defaultProps} />)

      await chooseAid('Source', formatSourceField('bunk_request_form'))

      expect(defaultProps.onFiltersChange).toHaveBeenCalledWith(
        expect.objectContaining({ source_field: 'bunk_request_form' })
      )
    })
  })

  describe('Empty and loading states', () => {
    it('shows loading state', () => {
      render(<PipelineBatchList {...defaultProps} isLoading={true} items={[]} />)

      expect(screen.getByText(/loading/i)).toBeInTheDocument()
    })

    it('shows empty state when no items', () => {
      render(<PipelineBatchList {...defaultProps} items={[]} />)

      expect(screen.getByText(/no results/i)).toBeInTheDocument()
    })

    it('renders error state when error prop is provided', () => {
      render(<PipelineBatchList {...defaultProps} error={new Error('Network failure')} />)
      expect(screen.getByText(/failed to load pipeline data/i)).toBeInTheDocument()
      expect(document.querySelectorAll('[role="row"]').length).toBe(0)
    })

    it('does not render error state when error is null', () => {
      render(<PipelineBatchList {...defaultProps} error={null} />)
      expect(screen.queryByText(/failed to load pipeline data/i)).not.toBeInTheDocument()
      expect(document.querySelectorAll('[role="row"]').length).toBeGreaterThan(0)
    })
  })

  describe('Result count', () => {
    it('shows visible row count derived from items', () => {
      render(<PipelineBatchList {...defaultProps} />)

      // 3 mock items -> "3 results"
      expect(screen.getByText(/3 results/i)).toBeInTheDocument()
    })
  })

  describe('Keyboard accessibility', () => {
    it('rows are keyboard-focusable with role=button', () => {
      render(<PipelineBatchList {...defaultProps} />)
      const rows = document.querySelectorAll('[role="rowgroup"] [role="row"]')
      expect(rows.length).toBeGreaterThan(0)
      rows.forEach((row) => {
        expect(row).toHaveAttribute('tabindex', '0')
        expect(row).toHaveAttribute('role', 'row')
      })
    })

    it('triggers row click on Enter key', async () => {
      render(<PipelineBatchList {...defaultProps} />)
      const firstRow = document.querySelector('[role="rowgroup"] [role="row"]') as HTMLElement
      firstRow.focus()
      await userEvent.keyboard('{Enter}')
      expect(defaultProps.onRowClick).toHaveBeenCalledWith(expect.any(String))
    })

    it('triggers row click on Space key', async () => {
      render(<PipelineBatchList {...defaultProps} />)
      const firstRow = document.querySelector('[role="rowgroup"] [role="row"]') as HTMLElement
      firstRow.focus()
      await userEvent.keyboard(' ')
      expect(defaultProps.onRowClick).toHaveBeenCalledWith(expect.any(String))
    })

    it('Enter in the name search never reloads the page', () => {
      render(<PipelineBatchList {...defaultProps} />)
      // A box inside a form is sent by the browser on Enter, which reloads the page and drops the picked run.
      expect(screen.getByPlaceholderText('Search names...').closest('form')).toBeNull()
    })

    it('toggles sort indicator on Enter key on sortable header', async () => {
      render(<PipelineBatchList {...defaultProps} />)
      const sortableButton = screen.getByRole('button', { name: 'Camper' })
      sortableButton.focus()
      await userEvent.keyboard('{Enter}')
      // Sorting is now client-side; aria-sort on the header reflects the applied order
      const header = sortableButton.closest('[role="columnheader"]') as HTMLElement
      const ariaSort = header.getAttribute('aria-sort') ?? ''
      expect(['ascending', 'descending']).toContain(ariaSort)
    })

    it('toggles sort indicator on Space key on sortable header', async () => {
      render(<PipelineBatchList {...defaultProps} />)
      const sortableButton = screen.getByRole('button', { name: 'Camper' })
      sortableButton.focus()
      await userEvent.keyboard(' ')
      const header = sortableButton.closest('[role="columnheader"]') as HTMLElement
      const ariaSort = header.getAttribute('aria-sort') ?? ''
      expect(['ascending', 'descending']).toContain(ariaSort)
    })
  })

  describe('disposition columns', () => {
    it('renders disposition_reason column with color-coded badges', () => {
      render(<PipelineBatchList {...defaultProps} />)
      const rows = document.querySelectorAll('[role="rowgroup"] [role="row"]')

      // Helper: find the inner badge span (leaf node, exact text match)
      const findBadge = (row: Element, text: string): Element | null => {
        const spans = Array.from(row.querySelectorAll('span'))
        return (
          spans.find((s) => s.children.length === 0 && String(s.textContent).trim() === text) ??
          null
        )
      }

      const [row0, row1, row2] = [rows[0] as Element, rows[1] as Element, rows[2] as Element]

      // First row: "exact_match" — resolved (green)
      const dispositionBadge = findBadge(row0, 'exact_match')
      expect(dispositionBadge).not.toBeNull()
      expect(dispositionBadge!.className).toMatch(/forest/)

      // Second row: "needs_review" — pending (amber)
      const pendingBadge = findBadge(row1, 'needs_review')
      expect(pendingBadge).not.toBeNull()
      expect(pendingBadge!.className).toMatch(/amber/)

      // Third row: "target_not_attending" — declined (red)
      const declinedBadge = findBadge(row2, 'target_not_attending')
      expect(declinedBadge).not.toBeNull()
      expect(declinedBadge!.className).toMatch(/bg-red/)
    })

    it('gives the source and the reason in full on hover, as a narrow column cuts them', () => {
      const cut = {
        ...mockItems[0]!,
        source_field: 'staff_not_bunk_with',
        disposition_reason: 'requester_not_attending',
      }
      render(<PipelineBatchList {...defaultProps} items={[cut]} />)
      for (const words of ['Do NOT Share Bunk With', 'requester_not_attending'])
        expect(screen.getByText(words, { selector: 'span' })).toHaveAttribute('title', words)
    })

    it('names the whole reason, and that it is reciprocal, on the cell', () => {
      render(<PipelineBatchList {...defaultProps} />)
      expect(screen.getByTitle('exact_match, reciprocal')).toHaveTextContent('exact_matchRecip')
      expect(screen.getByTitle('needs_review')).toBeInTheDocument()
    })

    it('renders is_reciprocal indicator when true', () => {
      render(<PipelineBatchList {...defaultProps} />)
      const rows = document.querySelectorAll('[role="rowgroup"] [role="row"]')

      // First row has is_reciprocal=true — should show "Recip" badge
      expect((rows[0] as Element).textContent).toMatch(/recip/i)

      // Second row has is_reciprocal=false — no "recip" indicator inside row's direct children
      expect((rows[1] as Element).textContent?.toLowerCase()).not.toMatch(/recip/)
    })

    it('renders Reason column header', () => {
      render(<PipelineBatchList {...defaultProps} />)
      const headers = document.querySelectorAll('[role="columnheader"]')
      const headerTexts = Array.from(headers).map((h) => String(h.textContent).trim())
      expect(headerTexts).toContain('Reason')
    })
  })

  describe('Search input (client-side)', () => {
    it('renders a search input field', () => {
      render(<PipelineBatchList {...defaultProps} />)
      const searchInput = screen.getByPlaceholderText(/search/i)
      expect(searchInput).toBeInTheDocument()
    })

    it('stays on the page when Enter is pressed in it: the run and the filters are not lost', async () => {
      const user = userEvent.setup()
      const submits: boolean[] = []
      const note = (event: Event) => {
        submits.push(event.defaultPrevented)
        event.preventDefault() // jsdom has no page to go to
      }
      document.addEventListener('submit', note)
      try {
        render(<PipelineBatchList {...defaultProps} />)
        await user.type(screen.getByPlaceholderText(/search/i), 'Emma{Enter}')
      } finally {
        document.removeEventListener('submit', note)
      }
      expect(submits).not.toContain(false)
      expect(screen.getByPlaceholderText(/search/i)).toHaveValue('Emma')
    })

    it('filters the visible list by requester_name as the user types', async () => {
      const user = userEvent.setup()
      render(<PipelineBatchList {...defaultProps} />)

      // All 3 rows visible at start
      expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
      expect(screen.getByText('Olivia Chen')).toBeInTheDocument()
      expect(screen.getByText('Tamsin Kobayashi')).toBeInTheDocument()

      const searchInput = screen.getByPlaceholderText(/search/i)
      await user.type(searchInput, 'Emma')

      // Only Emma's row should remain visible
      expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
      expect(screen.queryByText('Olivia Chen')).not.toBeInTheDocument()
      expect(screen.queryByText('Tamsin Kobayashi')).not.toBeInTheDocument()
    })

    it('filters the visible list by target_name as the user types', async () => {
      const user = userEvent.setup()
      render(<PipelineBatchList {...defaultProps} />)

      const searchInput = screen.getByPlaceholderText(/search/i)
      await user.type(searchInput, 'Noah')

      // Noah Williams is the target of Olivia Chen's request
      expect(screen.getByText('Olivia Chen')).toBeInTheDocument()
      expect(screen.queryByText('Emma Johnson')).not.toBeInTheDocument()
      expect(screen.queryByText('Tamsin Kobayashi')).not.toBeInTheDocument()
    })

    it('is case-insensitive', async () => {
      const user = userEvent.setup()
      render(<PipelineBatchList {...defaultProps} />)

      const searchInput = screen.getByPlaceholderText(/search/i)
      await user.type(searchInput, 'emma')

      expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
      expect(screen.queryByText('Olivia Chen')).not.toBeInTheDocument()
    })

    it('does NOT call onFiltersChange when the user types (client-side)', async () => {
      const user = userEvent.setup()
      render(<PipelineBatchList {...defaultProps} />)

      const searchInput = screen.getByPlaceholderText(/search/i)
      await user.type(searchInput, 'Emma')

      // Typing must not cause a network round-trip — onFiltersChange is for
      // server-roundtrip filters only. Client-side search stays local.
      expect(defaultProps.onFiltersChange).not.toHaveBeenCalled()
    })

    it('filters instantly on a single character (no minimum length)', async () => {
      const user = userEvent.setup()
      render(<PipelineBatchList {...defaultProps} />)

      const searchInput = screen.getByPlaceholderText(/search/i)
      await user.type(searchInput, 'J')

      // The search reads both names, in either case: only Emma Johnson's row has a "j"
      expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
      expect(screen.queryByText('Olivia Chen')).not.toBeInTheDocument()
      expect(screen.queryByText('Tamsin Kobayashi')).not.toBeInTheDocument()
    })
  })

  describe('Client-side filtering', () => {
    it('filters rows by final_status from filters prop without a network call', () => {
      render(<PipelineBatchList {...defaultProps} filters={{ final_status: 'RESOLVED' }} />)

      expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
      expect(screen.queryByText('Olivia Chen')).not.toBeInTheDocument()
      expect(screen.queryByText('Tamsin Kobayashi')).not.toBeInTheDocument()
    })

    it('filters rows by source_field from filters prop', () => {
      render(
        <PipelineBatchList {...defaultProps} filters={{ source_field: 'staff_not_bunk_with' }} />
      )

      expect(screen.getByText('Olivia Chen')).toBeInTheDocument()
      expect(screen.queryByText('Emma Johnson')).not.toBeInTheDocument()
      expect(screen.queryByText('Tamsin Kobayashi')).not.toBeInTheDocument()
    })

    it('filters rows by phase3_triggered from filters prop', () => {
      render(<PipelineBatchList {...defaultProps} filters={{ phase3_triggered: true }} />)

      // Only Olivia's row has phase3_triggered=true
      expect(screen.getByText('Olivia Chen')).toBeInTheDocument()
      expect(screen.queryByText('Emma Johnson')).not.toBeInTheDocument()
      expect(screen.queryByText('Tamsin Kobayashi')).not.toBeInTheDocument()
    })

    it('filters rows by min_confidence from filters prop', () => {
      render(<PipelineBatchList {...defaultProps} filters={{ min_confidence: 0.8 }} />)

      // Only Emma (0.95) meets >= 0.80 — Olivia (0.72) and Tamsin (0.35) excluded
      expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
      expect(screen.queryByText('Olivia Chen')).not.toBeInTheDocument()
      expect(screen.queryByText('Tamsin Kobayashi')).not.toBeInTheDocument()
    })
  })

  describe('Client-side sorting', () => {
    it('sorts ascending on first header click', async () => {
      const user = userEvent.setup()
      render(<PipelineBatchList {...defaultProps} />)

      await user.click(screen.getByRole('button', { name: 'Camper' }))

      // Sort is now applied client-side; first row should be Emma (alphabetical)
      const rows = document.querySelectorAll('[role="rowgroup"] [role="row"]')
      expect((rows[0] as Element).textContent).toContain('Emma Johnson')
      expect((rows[1] as Element).textContent).toContain('Olivia Chen')
      expect((rows[2] as Element).textContent).toContain('Tamsin Kobayashi')
    })
  })
})
