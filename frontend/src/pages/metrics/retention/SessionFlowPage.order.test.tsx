/** Session Flow lists each season's sessions in that season's own order, waits for the dates, and says when it has none. */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import SessionFlowPage from './SessionFlowPage'

const FLOW = [
  { source: 'Session 3', target: 'Session 2', value: 4 },
  { source: 'Starter Camp', target: 'Closing Camp', value: 5 },
  { source: 'Session 2', target: 'Did Not Return', value: 3 },
]
let flow: object[] = FLOW
vi.mock('../../../hooks/useNotCompared', async () => {
  const { nothingCancelled } = await import('../../../test/nothingCancelled')
  return { useNotCompared: () => nothingCancelled }
})
vi.mock('../../../hooks/useMetrics', () => ({
  useRetentionMetrics: () => ({
    data: { session_flow: flow, added_in: [] },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    isPlaceholderData: false,
  }),
}))
vi.mock('../../../hooks/useAddedIn', () => ({ useAddedIn: () => [] }))
vi.mock('../../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../../components/metrics/SessionFlowSankey', () => ({
  SessionFlowSankey: ({ data }: { data: { nodes: Array<{ name: string }> } }) => (
    <p data-testid="flow">{data.nodes.map((node) => node.name).join(', ')}</p>
  ),
}))

const main = (name: string, start_date: string) => ({ name, start_date, session_type: 'main' })
const lists = {
  2025: [
    main('Session 2', '2025-06-08'),
    main('Starter Camp', '2025-06-22'),
    main('Session 3', '2025-06-29'),
  ],
  2026: [main('Session 2', '2026-06-07'), main('Closing Camp', '2026-07-26')],
}
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    sessions: lists[2026],
    filterOptions: {},
    includeTeenPipeline: false,
  }),
}))
const refetch = { 2025: vi.fn(), 2026: vi.fn() }
/** What the read of a season's session list says in place of its answer. */
let state: Partial<Record<2025 | 2026, Record<string, unknown>>> = {}
vi.mock('../../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: (year: 2025 | 2026) => ({
    data: lists[year],
    isLoading: false,
    isPlaceholderData: false,
    isError: false,
    refetch: refetch[year],
    ...state[year],
  }),
}))

const drawn = () => screen.getByTestId('flow').textContent
const failed = { data: undefined, isError: true }

beforeEach(() => {
  state = {}
  flow = FLOW
  refetch[2025].mockClear()
  refetch[2026].mockClear()
})

describe("the sessions' order on Session Flow", () => {
  it("is each season's own, and no line stands above it", () => {
    render(<SessionFlowPage />)
    expect(drawn()).toBe(
      'Session 2 (from), Starter Camp (from), Session 3 (from), Session 2 (to), Closing Camp (to), Did Not Return'
    )
    expect(screen.queryByText(/session dates could not be loaded/)).toBeNull()
  })

  it.each([2025, 2026] as const)('waits for the dates of %i', (year) => {
    state = { [year]: { data: undefined, isLoading: true } }
    render(<SessionFlowPage />)
    expect(screen.getByText(/^Loading/)).toBeInTheDocument()
    expect(screen.queryByTestId('flow')).toBeNull()
  })

  it.each([2025, 2026] as const)(
    "after a switch of season, does not pass another season's order off as that of %i",
    (year) => {
      state = { [year]: { isPlaceholderData: true } }
      render(<SessionFlowPage />)
      expect(screen.getByText('Loading 2026…')).toBeInTheDocument()
      expect(screen.getByTestId('flow').closest('[inert]')).not.toBeNull()
    }
  )

  it.each([
    ["last year's", [2025], "Last year's session dates"],
    ["this year's", [2026], "This year's session dates"],
    ["both seasons'", [2025, 2026], 'The session dates'],
  ] as const)(
    'says so when %s dates could not be loaded, and asks only for those again',
    (_whose, years, words) => {
      state = Object.fromEntries(years.map((year) => [year, failed]))
      render(<SessionFlowPage />)
      expect(screen.getByTestId('flow')).toBeInTheDocument()
      const line = screen.getByText(
        `${words} could not be loaded, so the sessions may be out of order.`,
        { exact: false }
      )
      fireEvent.click(within(line).getByRole('button', { name: 'Try again' }))
      for (const year of [2025, 2026] as const)
        expect(refetch[year]).toHaveBeenCalledTimes(
          (years as readonly number[]).includes(year) ? 1 : 0
        )
    }
  )

  it('keeps the order and says nothing about it when only a later refresh of the dates failed', () => {
    state = { 2025: { isError: true }, 2026: { isError: true } }
    render(<SessionFlowPage />)
    expect(drawn()).toMatch(/^Session 2 \(from\), Starter Camp \(from\)/)
    expect(screen.queryByText(/session dates could not be loaded/)).toBeNull()
  })

  it.each([2025, 2026] as const)(
    'keeps the chart and the line, dimmed, while Try again asks for the dates of %i',
    (year) => {
      state = { [year]: { data: undefined, isLoading: true, isFetched: true } }
      render(<SessionFlowPage />)
      expect(screen.getByText('Loading 2026…')).toBeInTheDocument()
      expect(screen.getByTestId('flow').closest('[inert]')).not.toBeNull()
      expect(screen.getByText(/session dates could not be loaded/)).toBeInTheDocument()
    }
  )

  it('says so when there is no flow to draw', () => {
    flow = []
    render(<SessionFlowPage />)
    expect(screen.getByText('No session flow data available')).toBeInTheDocument()
  })
})
