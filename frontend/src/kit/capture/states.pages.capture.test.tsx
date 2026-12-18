// Capture proof for family `state` (07a, commit A): page-level loading states.
import { screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import PipelineDebugPage from '../../pages/summer/PipelineDebugPage'
import ScenarioComparisonPage from '../../pages/ScenarioComparisonPage'
import SolverDebugPage from '../../pages/summer/SolverDebugPage'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { pendingClient, renderCapture } from '../../test/captureStateHarness'

vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () => new Promise(() => {}),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('../../hooks/useRunPhase', () => ({
  useRunFromPhase: () => ({ isPending: true, mutate: () => {} }),
  useRunFullTrace: () => ({ isPending: false, mutate: () => {} }),
}))

describe('state capture: pages', () => {
  it('ScenarioComparisonPage auth loading', () => {
    const { container } = renderCapture(<ScenarioComparisonPage />, {
      client: pendingClient(),
      auth: { isLoading: true },
    })
    expectFixture('state', 'scenario-comparison-page-auth-loading', normalisedHtml(container))
  })
  it('SolverDebugPage runs loading', async () => {
    renderCapture(<SolverDebugPage />, { client: pendingClient() })
    const el = await screen.findByText('Loading solver runs…')
    expectFixture('state', 'solver-debug-page-runs-loading', normalisedOuterHtml(el))
  })
  it('PipelineDebugPage running phase', async () => {
    renderCapture(
      <Routes>
        <Route path="/summer/debug/pipeline/:traceId" element={<PipelineDebugPage />} />
      </Routes>,
      { client: pendingClient(), route: '/summer/debug/pipeline/trace-1' }
    )
    const el = await screen.findByText('Running phase...')
    await waitFor(() => el.isConnected)
    expectFixture('state', 'pipeline-debug-page-running-phase', normalisedOuterHtml(el))
  })
})
