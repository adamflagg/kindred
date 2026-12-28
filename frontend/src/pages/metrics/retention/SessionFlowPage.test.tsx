/**
 * Session Flow shows the sessions added to a picked one as last year's boxes of their own, so it says why they are
 * there, in the words Retention's own page uses (owner, 2026-12-28).
 */
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import SessionFlowPage from './SessionFlowPage'

const read = vi.hoisted((): { added: object[]; flow: object[] } => ({ added: [], flow: [] }))
vi.mock('../../../hooks/useMetrics', () => ({
  useRetentionMetrics: () => ({
    data: { session_flow: read.flow, added_in: read.added },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    isPlaceholderData: false,
  }),
}))
vi.mock('../../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: () => ({ data: [], isLoading: false }),
}))
const picked = vi.hoisted((): { id: number | null } => ({ id: null }))
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: picked.id,
    sessions: [
      { cm_id: 9100012, name: 'Session 2', start_date: '2026-06-21', session_type: 'main' },
    ],
    filterOptions: {},
    includeTeenPipeline: false,
  }),
}))
vi.mock('../../../hooks/usePickedParts', () => ({ usePickedParts: () => null }))
vi.mock('../../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../../components/metrics/SessionFlowSankey', () => ({
  SessionFlowSankey: ({ title }: { title: string }) => <h3>{title}</h3>,
}))

beforeEach(() => {
  picked.id = 9100012
  read.added = [{ name: 'Session 2a', prior: 14, folded: true }]
  read.flow = [
    { source: 'Session 2a', target: 'Session 2', value: 9 },
    { source: 'Session 2', target: 'Session 2', value: 30 },
  ]
})

describe('SessionFlowPage', () => {
  it('names the sessions added to the picked one, above the chart', () => {
    render(<SessionFlowPage />)
    const line = screen.getByText(/^To compare fairly,/)
    expect(line).toHaveTextContent(
      'To compare fairly, 2025’s Session 2 also counts Session 2a (14), which ran during the same dates and isn’t offered in 2026.'
    )
    const chart = screen.getByText('Session Flow: 2025 → 2026')
    expect(line.compareDocumentPosition(chart) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it.each([
    ['nothing was added', () => (read.added = [])],
    ['no session is picked', () => (picked.id = null)],
    ['there is no flow to draw', () => (read.flow = [])],
  ])('says nothing when %s', (_when, set) => {
    set()
    render(<SessionFlowPage />)
    expect(screen.queryByText(/^To compare fairly,/)).not.toBeInTheDocument()
  })
})
