// Commit A for plan 06 (toolbars): the social graph's head band, pinned on the unmigrated code. The layout
// worker and cytoscape are stubbed as in states.graph.capture.test.tsx.
import { screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import SocialNetworkGraph from '../../components/SocialNetworkGraph'
import { renderCapture } from '../../test/captureStateHarness'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'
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

describe('plan 06 capture: social graph head', () => {
  it('graph-head', async () => {
    vi.stubGlobal('Worker', SilentWorker)
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    const title = await screen.findByText('Social Network Graph', undefined, CAPTURE_WAIT)
    expectFixture(
      'toolbar',
      'graph-head',
      outer(need(title.closest('[class~="z-30"]'), 'graph head'))
    )
    vi.unstubAllGlobals()
  })
})
