/** Pipeline keeps the season its address names, whichever of its buttons moves to a trace, back, or on to a camper. */
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

const idle = vi.hoisted(() => ({ data: undefined, isLoading: false, error: null, isError: false }))
const TRACE = vi.hoisted(() => ({
  requester_cm_id: 1000001,
  source_field: 'share_bunk_with',
  trace_data: { pre_phase1: { requester_info: { name: 'Emma Johnson' } } },
}))
/** A finished run answers with the trace it made. */
const finished = vi.hoisted(() => () => ({
  mutate: (_request: unknown, on?: { onSuccess: (result: { trace_id: string }) => void }) =>
    on?.onSuccess({ trace_id: 'made' }),
  isPending: false,
  isError: false,
  error: null,
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../../hooks/usePipelineRuns', () => ({
  usePipelineRuns: () => ({ ...idle, data: { items: [] } }),
  useToggleRunPin: () => ({ mutate: vi.fn() }),
}))
vi.mock('../../hooks/usePipelineSummary', () => ({
  usePipelineSummary: () => ({ ...idle, data: { items: [] } }),
}))
vi.mock('../../hooks/usePipelineTrace', () => ({
  usePipelineTrace: (id: string | null) => (id === null ? idle : { ...idle, data: TRACE }),
}))
vi.mock('../../hooks/useRunPhase', () => ({
  useRunFromPhase: finished,
  useRunFullTrace: finished,
}))
interface Parts {
  onSelectRun: (id: string) => void
  onRowClick: (id: string) => void
  onRerunPhase: (phase: string) => void
  onRunFromHere: (phase: string) => void
  onViewAllTraces: () => void
  onRunTrace: (requests: string[], sessions: number[], stopAt: null) => void
}
vi.mock('../../components/pipeline-debug', () => ({
  PipelineRunSelector: (p: Parts) => <button onClick={() => p.onSelectRun('run')}>pick run</button>,
  PipelineBatchList: (p: Parts) => <button onClick={() => p.onRowClick('row')}>row</button>,
  PipelineSidebar: (p: Parts) => <button onClick={p.onViewAllTraces}>all traces</button>,
  PipelineDetailPanel: (p: Parts) => (
    <>
      <button onClick={() => p.onRerunPhase('phase1')}>rerun</button>
      <button onClick={() => p.onRunFromHere('phase1')}>from here</button>
    </>
  ),
  NewTraceModal: (p: Parts) => <button onClick={() => p.onRunTrace([], [], null)}>new</button>,
}))

import PipelineDebugPage from './PipelineDebugPage'

const At = () => {
  const { pathname, search } = useLocation()
  return <output>[{pathname + search}]</output>
}
const BATCH = '/summer/debug/pipeline'
function open(address: string) {
  render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        {[BATCH, `${BATCH}/:traceId`].map((path) => (
          <Route key={path} path={path} element={<PipelineDebugPage />} />
        ))}
      </Routes>
      <At />
    </MemoryRouter>
  )
}

describe('Pipeline keeps the season of its address', () => {
  it.each([
    ['a row', `${BATCH}?year=2025`, ['pick run', 'row'], `${BATCH}/row?year=2025`],
    ['a new trace', `${BATCH}?year=2025`, ['new'], `${BATCH}/made?year=2025`],
    ['a rerun phase', `${BATCH}/one?year=2025`, ['rerun'], `${BATCH}/made?year=2025`],
    ['a run from a phase', `${BATCH}/one?year=2025`, ['from here'], `${BATCH}/made?year=2025`],
    ['the way back', `${BATCH}/one?year=2025`, ['Back to batch view'], `${BATCH}?year=2025`],
    ['all traces', `${BATCH}/one?year=2025`, ['all traces'], `${BATCH}?year=2025`],
    ['a row, with no season in the address', BATCH, ['pick run', 'row'], `${BATCH}/row`],
  ])('%s', (_what, address, presses, lands) => {
    open(address)
    for (const name of presses) fireEvent.click(screen.getByRole('button', { name }))
    expect(screen.getByRole('status')).toHaveTextContent(`[${lands}]`)
  })

  it("the camper's link", () => {
    open(`${BATCH}/one?year=2025`)
    expect(screen.getByRole('link', { name: 'Emma Johnson' })).toHaveAttribute(
      'href',
      '/camper/1000001?year=2025'
    )
  })
})
