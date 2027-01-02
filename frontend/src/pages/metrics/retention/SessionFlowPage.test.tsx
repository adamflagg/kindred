/**
 * Session Flow shows the sessions added to a picked one as last year's boxes of their own, so it says why they are
 * there, in the words Retention's own page uses (owner, 2026-12-28).
 */
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { setSessionNames } from '../../../utils/sessionNameBook'
import SessionFlowPage from './SessionFlowPage'

const read = vi.hoisted((): { added: object[]; flow: object[] } => ({ added: [], flow: [] }))
const cancelled = vi.hoisted((): { told: object | null } => ({ told: null }))
vi.mock('../../../hooks/useNotCompared', async () => {
  const { nothingCancelled } = await import('../../../test/nothingCancelled')
  return { useNotCompared: () => ({ ...nothingCancelled, ...cancelled.told }) }
})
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
      {
        ...{ cm_id: 9100012, name: 'Session 2', year: 2026 },
        ...{ start_date: '2026-06-21', session_type: 'main' },
      },
    ],
    filterOptions: {},
    includeTeenPipeline: false,
  }),
}))
vi.mock('../../../hooks/useSessionLineages', () => ({
  useSessionLineages: () => ({ data: undefined }),
}))
vi.mock('../../../hooks/usePickedParts', () => ({ usePickedParts: () => null }))
vi.mock('../../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../../components/metrics/SessionFlowSankey', () => ({
  SessionFlowSankey: (p: { title: string; data: { nodes: Array<{ name: string }> } }) => (
    <>
      <h3>{p.title}</h3>
      <p data-testid="flow">{p.data.nodes.map((node) => node.name).join(', ')}</p>
    </>
  ),
}))

beforeEach(() => {
  picked.id = 9100012
  cancelled.told = null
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

  it('says why there is no flow when last year was cancelled', () => {
    read.flow = []
    cancelled.told = { data: { cancelled_seasons: [2025], nothing_left: true } }
    render(<SessionFlowPage />)
    expect(screen.getByText('No session flow data available')).toBeInTheDocument()
    expect(
      screen.getByText('2025 is not compared: all its sessions were cancelled.')
    ).toBeInTheDocument()
  })

  describe('sessions staff gave a short name', () => {
    const given = (year: number, name: string, session_type: string, short_name: string) => ({
      ...{ year, cm_id: 1, name, session_type, parent_id: 0, short_name, tiny_name: '' },
    })
    afterEach(() => setSessionNames([]))

    it('go by it in the line and in the boxes, each side by its own season', () => {
      setSessionNames([
        given(2026, 'Session 2', 'main', 'Second Session'),
        given(2025, 'Session 2a', 'embedded', 'Mini Two'),
      ])
      render(<SessionFlowPage />)
      expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent(
        '2025’s Second Session also counts Mini Two (14)'
      )
      expect(screen.getByTestId('flow')).toHaveTextContent(
        /^Session 2 \(from\), Mini Two \(from\), Second Session \(to\)$/
      )
    })

    it('an added quest too', () => {
      read.added = [{ name: 'Quest H20', prior: 6, folded: true }]
      read.flow = [{ source: 'Quest H20', target: 'Session 2', value: 6 }]
      setSessionNames([given(2025, 'Quest H20', 'quest', 'River Quest')])
      render(<SessionFlowPage />)
      expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent('River Quest (6)')
      expect(screen.getByTestId('flow')).toHaveTextContent(/^River Quest \(from\)/)
    })
  })
})
