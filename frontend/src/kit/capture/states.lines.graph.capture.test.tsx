// Capture proof for family `state` (07b, commit A): bunk graph modal and board area states.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { screen } from '@testing-library/react'
import { beforeEach, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'

const graph = vi.hoisted(() => ({ mode: 'never' }))
vi.mock('../../services/socialGraph', () => ({
  socialGraphService: {
    getBunkSocialGraph: () =>
      graph.mode === 'never'
        ? new Promise(() => {})
        : graph.mode === 'fail'
          ? Promise.reject(new Error('Boom'))
          : Promise.resolve({ nodes: [], edges: [], metadata: {} }),
  },
}))
vi.mock('../../services/GraphCacheService', () => ({
  graphCacheService: {
    getBunkGraph: (_b: number, _s: number, loader: () => Promise<unknown>) => loader(),
  },
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getFullList: () => Promise.resolve([]),
      getList: () => Promise.resolve({ items: [], totalItems: 0 }),
    }),
    authStore: { isValid: true, model: { id: 'u1' }, onChange: vi.fn() },
  },
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () => new Promise(() => {}),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('../../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))
vi.mock('cytoscape', () => ({ default: Object.assign(() => ({}), { use: () => {} }) }))
vi.mock('cytoscape-fcose', () => ({ default: {} }))
vi.mock('../../components/CamperDetailsPanel', () => ({ default: () => null }))
vi.mock('../../components/FloatingUnassignedBadge', () => ({ default: () => null }))
vi.mock('../../components/LockGroupActionBar', () => ({ default: () => null }))
vi.mock('../../components/LockGroupPanel', () => ({ default: () => null }))
vi.mock('../../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    pendingCampers: [],
    clearPendingCampers: () => {},
    addPendingCamper: () => {},
    removePendingCamper: () => {},
    getCamperLockState: () => 'none',
    getCamperLockGroup: () => null,
    getGroupMembers: () => [],
    scenarioId: null,
    sessionPbId: null,
    isDraftMode: false,
    isLockPanelOpen: false,
    setIsLockPanelOpen: () => {},
    selectedGroupId: null,
    setSelectedGroupId: () => {},
    groups: [],
    membersByGroup: new Map(),
  }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}))

import BunkingBoardByArea from '../../components/BunkingBoardByArea'
import BunkSocialGraphModal from '../../components/BunkSocialGraphModal'
import { CAPTURE_WAIT } from './wait'

beforeEach(() => {
  graph.mode = 'never'
})

function modal() {
  return renderCapture(
    <BunkSocialGraphModal
      bunkCmId={1001}
      bunkName="B-3"
      sessionCmId={1000001}
      year={2026}
      isOpen
      onClose={() => {}}
    />
  )
}

describe('state capture: graph modal and board', () => {
  it('BunkSocialGraphModal loading', () => {
    modal()
    expectFixture(
      'state',
      'bunk-social-graph-modal-loading',
      normalisedOuterHtml(
        screen.getByText('Loading bunk social network...').parentElement as Element
      )
    )
  })
  it('BunkSocialGraphModal empty', async () => {
    graph.mode = 'empty'
    modal()
    const el = await screen.findByText('No Campers Found', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'bunk-social-graph-modal-empty',
      normalisedOuterHtml((el.parentElement as Element).parentElement as Element)
    )
  })
  // Scan follow-up (#3582): fixture generated on the unmigrated base tree, asserted at head.
  it('BunkSocialGraphModal no data', async () => {
    graph.mode = 'fail'
    modal()
    const el = await screen.findByText('No social network data available', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'bunk-social-graph-modal-no-data',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
  it('BunkingBoardByArea no bunks', () => {
    renderCapture(
      <BunkingBoardByArea
        sessionId="s1"
        sessionCmId={1000001}
        bunks={[]}
        campers={[]}
        selectedArea="boys"
        onAreaChange={() => {}}
        onCamperMove={() => Promise.resolve()}
        onCampersMove={() => Promise.resolve()}
      />
    )
    expectFixture(
      'state',
      'bunking-board-by-area-no-bunks',
      normalisedOuterHtml(screen.getByText('No bunks in this area').parentElement as Element)
    )
  })
})
