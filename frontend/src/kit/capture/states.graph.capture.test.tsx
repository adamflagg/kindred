// Capture proof for family `state` (07a, commit A): the social graph's layout-computing overlay.
// The layout worker is stubbed so it never answers; cytoscape itself runs headless.
import { screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import SocialNetworkGraph from '../../components/SocialNetworkGraph'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'
import { CAPTURE_WAIT } from './wait'

const graph = {
  nodes: [
    {
      id: 1,
      name: 'Emma Johnson',
      grade: 6,
      bunk_cm_id: null,
      centrality: 0,
      clustering: 0,
      community: null,
    },
    {
      id: 2,
      name: 'Liam Garcia',
      grade: 6,
      bunk_cm_id: null,
      centrality: 0,
      clustering: 0,
      community: null,
    },
  ],
  edges: [],
  metrics: {},
}
vi.mock('../../hooks/useScopedGraphData', () => ({
  useScopedGraphData: () => ({ data: graph, isLoading: false, error: null, isFetching: false }),
}))
vi.mock('../../hooks/useBunkNames', () => ({ useBunkNames: () => ({ data: [] }) }))
vi.mock('../../hooks/useLinkedAgSession', () => ({
  useLinkedAgSession: () => ({ data: null }),
}))

// jsdom has no canvas, so cytoscape cannot build a real core. A permissive stand-in takes every
// call; only the overlay under test matters here.
vi.mock('cytoscape', () => {
  const make = (): unknown => {
    const fn = () => {}
    const stub: unknown = new Proxy(fn, {
      get: (_t, prop) => (prop === 'destroyed' ? () => false : () => stub),
      apply: () => stub,
    })
    return stub
  }
  function cytoscape() {
    return make()
  }
  cytoscape.use = () => {}
  cytoscape.prototype = { fcose: true, bubbleSets: true, svg: true }
  return { default: cytoscape }
})

class SilentWorker {
  addEventListener() {}
  removeEventListener() {}
  postMessage() {}
  terminate() {}
}

describe('state capture: social graph', () => {
  it('SocialNetworkGraph computing layout', async () => {
    vi.stubGlobal('Worker', SilentWorker)
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    const el = await screen.findByText('Computing layout...', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'social-network-graph-computing-layout',
      normalisedOuterHtml((el.parentElement as Element).parentElement as Element)
    )
    vi.unstubAllGlobals()
  })
})
