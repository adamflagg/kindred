// Kit capture 09a (checkbox): BunkSocialGraphModal's "Show other bunks" box.
// Cytoscape is stubbed (it needs a layout engine); the graph data comes from a stubbed cache service.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import BunkSocialGraphModal from '../../components/BunkSocialGraphModal'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'
import { CAPTURE_WAIT } from './wait'

vi.mock('cytoscape', () => {
  const stub: unknown = new Proxy(function () {}, {
    get: (_t, key) => (key === 'destroyed' ? () => false : () => stub),
    apply: () => stub,
  })
  const cytoscape = Object.assign(() => stub, { use: vi.fn() })
  return { default: cytoscape }
})
vi.mock('cytoscape-fcose', () => ({ default: {} }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
vi.mock('../../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn(() => ({
      getList: vi.fn().mockResolvedValue({ items: [] }),
      getFullList: vi.fn().mockResolvedValue([]),
    })),
    authStore: { isValid: true, model: { id: 'test-user' } },
  },
}))
vi.mock('../../services/GraphCacheService', () => ({
  graphCacheService: {
    getBunkGraph: vi.fn().mockResolvedValue({
      bunk_cm_id: 1001,
      bunk_name: 'G-3',
      nodes: [
        {
          id: 100,
          name: 'Emma Johnson',
          grade: 5,
          bunk_cm_id: 1001,
          centrality: 0.5,
          clustering: 0.5,
          community: 0,
        },
        {
          id: 101,
          name: 'Liam Garcia',
          grade: 5,
          bunk_cm_id: 1001,
          centrality: 0.5,
          clustering: 0.5,
          community: 0,
        },
      ],
      edges: [],
      metrics: {
        cohesion_score: 0.5,
        average_degree: 1,
        density: 0.5,
        isolated_count: 0,
        suggestions: [],
      },
      health_score: 0.8,
    }),
  },
}))

describe('checkbox capture: social graph', () => {
  it('BunkSocialGraphModal.open', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <BunkSocialGraphModal
          bunkCmId={1001}
          bunkName="G-3"
          sessionCmId={1000001}
          year={2026}
          isOpen
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    )
    await screen.findByLabelText(
      'Show requests to campers outside this bunk',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('checkbox', 'bunk-social-graph-modal-open', boxSites(document.body))
  })
})
