/**
 * TDD Tests for PipelineRunSelector component.
 *
 * Tests that the run selector:
 * - Renders a dropdown of pipeline runs with metadata
 * - Displays timestamp, session, trace count, and status breakdown
 * - Calls onSelectRun when a run is selected
 * - Shows pin button and calls toggle pin on click
 * - Shows source fields as badges
 * - Shows empty state when no runs available
 */

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { KIT_FIELD_LABEL } from '../../kit/tokens'
import { PipelineRunSelector } from './PipelineRunSelector'
import type { PipelineRun } from './types'
import { aidOptions, aidPicked, aidPicker, chooseAid } from '../../test/aidPicker'

const mockRuns: PipelineRun[] = [
  {
    id: 'rec1',
    run_id: 'run-abc-123',
    year: 2026,
    session: 'all',
    source_fields: ['bunk_with', 'not_bunk_with'],
    limit_param: 0,
    force: false,
    trace_count: 42,
    status_breakdown: { resolved: 30, pending: 8, declined: 4, skipped: 0 },
    pinned: false,
    created: '2026-03-15T10:30:00Z',
  },
  {
    id: 'rec2',
    run_id: 'run-def-456',
    year: 2026,
    session: '1',
    source_fields: ['bunk_with'],
    limit_param: 10,
    force: true,
    trace_count: 10,
    status_breakdown: { resolved: 7, pending: 2, declined: 1, skipped: 0 },
    pinned: true,
    created: '2026-03-14T08:15:00Z',
  },
]

describe('PipelineRunSelector', () => {
  const defaultProps = {
    runs: mockRuns,
    selectedRunId: null as string | null,
    onSelectRun: vi.fn(),
    onTogglePin: vi.fn(),
    isPinning: false,
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders a dropdown with run options', () => {
    render(<PipelineRunSelector {...defaultProps} />)

    // Should show the placeholder text when nothing is selected
    expect(screen.getByText(/select a run/i)).toBeInTheDocument()
  })

  it('names the picker with the dark field label', () => {
    render(<PipelineRunSelector {...defaultProps} />)
    expect(screen.getByText('Run')).toHaveClass(...KIT_FIELD_LABEL.split(' '))
  })

  it('displays run metadata in dropdown options', async () => {
    render(<PipelineRunSelector {...defaultProps} selectedRunId={null} />)

    // Both runs should be listed
    // +1 for the "Select a run..." choice, which clears the pick
    expect(await aidOptions('Pipeline run')).toHaveLength(3)
  })

  it('shows trace count for each run option', async () => {
    render(<PipelineRunSelector {...defaultProps} />)

    const words = (await aidOptions('Pipeline run')).join(' | ')
    expect(words).toMatch(/42 traces/i)
    expect(words).toMatch(/10 traces/i)
  })

  it('shows session info for each run', async () => {
    render(<PipelineRunSelector {...defaultProps} />)

    const words = (await aidOptions('Pipeline run')).join(' | ')
    expect(words).toMatch(/session: all/i)
    expect(words).toMatch(/session: 1/i)
  })

  it('shows status breakdown counts for selected run', () => {
    render(<PipelineRunSelector {...defaultProps} selectedRunId="run-abc-123" />)

    // Status badges in metadata panel show resolved/pending/declined counts
    // Use getAllByText since the number may appear in both option text and badge
    const badges = screen.getAllByText('30')
    expect(badges.length).toBeGreaterThanOrEqual(1)
    const pendingBadges = screen.getAllByText('8')
    expect(pendingBadges.length).toBeGreaterThanOrEqual(1)
  })

  it('calls onSelectRun when a run is chosen', async () => {
    render(<PipelineRunSelector {...defaultProps} />)

    const first = (await aidOptions('Pipeline run')).find((o) => o.includes('42 traces')) ?? ''
    await chooseAid('Pipeline run', first)

    expect(defaultProps.onSelectRun).toHaveBeenCalledWith('run-abc-123')
  })

  it('says nothing when the run already picked is picked again, so the filters under it stay', async () => {
    const onSelectRun = vi.fn()
    render(
      <PipelineRunSelector
        {...defaultProps}
        selectedRunId="run-abc-123"
        onSelectRun={onSelectRun}
      />
    )

    await chooseAid('Pipeline run', /42 traces/)
    expect(onSelectRun).not.toHaveBeenCalled()

    await chooseAid('Pipeline run', /10 traces/)
    expect(onSelectRun).toHaveBeenCalledTimes(1)
  })

  it('shows a long run whole in the open list, and cuts the picked one at the row, never past the page', async () => {
    render(<PipelineRunSelector {...defaultProps} />)

    await userEvent.click(aidPicker('Pipeline run'))
    // A run over many sessions names every one of their ids. The kit's own list stops at 320px.
    const box = screen.getByRole('listbox').parentElement
    expect(box).toHaveClass('[&_[role=listbox]]:max-w-[80vw]')
    expect(box).toHaveClass('min-w-0', '[&>button]:min-w-0')
  })

  it('highlights the selected run', () => {
    render(<PipelineRunSelector {...defaultProps} selectedRunId="run-abc-123" />)

    expect(aidPicked('Pipeline run')).toMatch(/42 traces/)
  })

  it('renders pin button for selected run', () => {
    render(<PipelineRunSelector {...defaultProps} selectedRunId="run-abc-123" />)

    const pinButton = screen.getByRole('button', { name: /pin/i })
    expect(pinButton).toBeInTheDocument()
  })

  it('calls onTogglePin when pin button is clicked', async () => {
    const user = userEvent.setup()
    render(<PipelineRunSelector {...defaultProps} selectedRunId="run-abc-123" />)

    const pinButton = screen.getByRole('button', { name: /pin/i })
    await user.click(pinButton)

    expect(defaultProps.onTogglePin).toHaveBeenCalledWith('run-abc-123')
  })

  it('shows pinned indicator for pinned run', () => {
    render(<PipelineRunSelector {...defaultProps} selectedRunId="run-def-456" />)

    // Pinned run should show the unpin label
    const pinButton = screen.getByRole('button', { name: /unpin/i })
    expect(pinButton).toBeInTheDocument()
  })

  it('disables pin button while pinning', () => {
    render(<PipelineRunSelector {...defaultProps} selectedRunId="run-abc-123" isPinning={true} />)

    const pinButton = screen.getByRole('button', { name: /pin/i })
    expect(pinButton).toBeDisabled()
  })

  it('shows metadata panel when a run is selected', () => {
    render(<PipelineRunSelector {...defaultProps} selectedRunId="run-abc-123" />)

    // Should display source fields as badges in the metadata panel
    // Use getAllByText since field names appear in both option text and metadata badges
    const bunkWithElements = screen.getAllByText('bunk_with')
    expect(bunkWithElements.length).toBeGreaterThanOrEqual(1)
    const notBunkWithElements = screen.getAllByText('not_bunk_with')
    expect(notBunkWithElements.length).toBeGreaterThanOrEqual(1)
  })

  it('shows force indicator when run used force mode', () => {
    render(<PipelineRunSelector {...defaultProps} selectedRunId="run-def-456" />)

    expect(screen.getByText(/force/i)).toBeInTheDocument()
  })

  it('shows empty state when no runs exist', () => {
    render(<PipelineRunSelector {...defaultProps} runs={[]} />)

    expect(screen.getByText(/no pipeline runs/i)).toBeInTheDocument()
  })
})
