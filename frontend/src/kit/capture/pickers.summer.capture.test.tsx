// Commit A for plan 05, Summer boards: listbox, panel and popover pickers pinned on the unmigrated code.
// Setups follow AllCampersView.test, SessionHeader.test, LockGroupPanel.test and the state-family harness.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { renderCapture } from '../../test/captureStateHarness'
import { createWrapper } from '../../test/testUtils'
import { around, capture, must } from './pickerHelpers'
import { CAPTURE_WAIT } from './wait'

// ── AllCampersView data ──────────────────────────────────────────────────────
const SESSIONS = [
  {
    id: 'pb-main',
    cm_id: 1000001,
    name: 'Session 2',
    session_type: 'main',
    start_date: '2025-06-01',
    end_date: '2025-06-14',
    year: 2025,
    created: '',
    updated: '',
  },
  {
    id: 'pb-quest',
    cm_id: 1000002,
    name: 'Quest: Pacific Crest',
    session_type: 'quest',
    start_date: '2025-07-01',
    end_date: '2025-07-14',
    year: 2025,
    created: '',
    updated: '',
  },
  {
    id: 'pb-scit',
    cm_id: 1000003,
    name: 'SCIT: Rising 12th',
    session_type: 'scit',
    start_date: '2025-06-01',
    end_date: '2025-06-14',
    year: 2025,
    created: '',
    updated: '',
  },
]
const BUNKS = [
  { id: 'bunk-1', name: 'B-1', cm_id: 1000101, gender: 'M', year: 2025 },
  { id: 'bunk-2', name: 'G-1', cm_id: 1000102, gender: 'F', year: 2025 },
]
const CAMPERS = [
  {
    id: '1:1000001',
    name: 'Emma Johnson',
    first_name: 'Emma',
    last_name: 'Johnson',
    age: 12,
    grade: 6,
    gender: 'F',
    person_cm_id: 1,
    session_cm_id: 1000001,
    created: '',
    updated: '',
  },
]

vi.mock('../../hooks/useCurrentYear', async () => {
  const actual = await vi.importActual<typeof import('../../hooks/useCurrentYear')>(
    '../../hooks/useCurrentYear'
  )
  return { ...actual, useYear: () => 2025 }
})
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () =>
        Promise.resolve(
          name === 'camp_sessions'
            ? SESSIONS
            : name === 'saved_scenarios'
              ? [
                  { id: 'sc1', name: 'Balanced Cabins v3' },
                  { id: 'sc2', name: 'Strict Grades' },
                ]
              : []
        ),
    }),
    filter: () => '',
    authStore: { isValid: true, model: { id: 'test-user' }, onChange: vi.fn() },
  },
}))
vi.mock('../../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: () => Promise.resolve([{ id: 'att-1' }]),
  fetchAssignmentsWithBunks: () => Promise.resolve([]),
  fetchBunksWithPlansForYear: () =>
    Promise.resolve({
      bunks: BUNKS,
      bunkPlans: [
        { id: 'plan-1', bunk: 'bunk-1', session: 'pb-main' },
        { id: 'plan-2', bunk: 'bunk-2', session: 'pb-main' },
      ],
    }),
}))
vi.mock('../../utils/transforms', () => ({
  buildCampersFromData: () => CAMPERS,
  createLookupMaps: () => ({ assignments: new Map(), bunks: new Map() }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

// ── SessionHeader and LockGroupPanel mocks ───────────────────────────────────
vi.mock('../../components/PreValidateRequestsButton', () => ({
  default: () => <button>Pre-check</button>,
}))
vi.mock('../../components/ValidateBunkingButton', () => ({
  default: () => <button>Validate Bunking</button>,
}))
vi.mock('../../components/BunkingLegend', () => ({
  BunkingLegendButton: () => <button>Legend</button>,
}))
vi.mock('../../components/ModeBadge', () => ({
  default: ({ isProductionMode }: { isProductionMode: boolean }) => (
    <span>{isProductionMode ? 'CM' : 'Draft'}</span>
  ),
}))
vi.mock('../../components/OptimizeBunksButton', () => ({
  default: () => <button>Optimize Bunks</button>,
}))
vi.mock('../../utils/sessionDisplay', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/sessionDisplay')>()),
  getFormattedSessionName: () => 'Session 1',
}))

const lock = vi.hoisted(() => ({
  groups: [] as unknown[],
  grouped: false,
}))
vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')
  return {
    ...actual,
    useQuery: (opts: { queryKey: unknown[] }) => {
      const key = String(opts.queryKey[0] ?? '')
      if (key === 'locked-groups-panel' || key === 'locked-group-members-panel') {
        return { data: lock.groups, isLoading: false, isError: false, error: null }
      }
      return (actual.useQuery as (o: unknown) => unknown)(opts)
    },
    useQueryClient: () => ({ invalidateQueries: () => {} }),
    useMutation: () => ({
      mutate: () => {},
      mutateAsync: () => Promise.resolve(),
      isPending: false,
    }),
  }
})
vi.mock('../../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    isActionBarVisible: false,
    isLockPanelOpen: true,
    groups: [],
    membersByGroup: {},
    selectedGroupId: null,
    setSelectedGroupId: vi.fn(),
    setIsLockPanelOpen: vi.fn(),
    scenarioId: 'scn-1',
    sessionPbId: 'sess-1',
    isDraftMode: true,
    getCamperLockGroup: () => (lock.grouped ? { id: 'group-abc' } : null),
    addCamperToGroup: vi.fn(),
  }),
}))

const { default: AllCampersView } = await import('../../components/AllCampersView')
const { default: CampersView } = await import('../../components/CampersView')
const { default: ScenarioComparisonPage } = await import('../../pages/ScenarioComparisonPage')
const { default: SessionHeader } = await import('../../components/session/SessionHeader')
const { default: LockGroupPanel } = await import('../../components/LockGroupPanel')
const { default: EditableRequestType } = await import('../../components/EditableRequestType')
const { MemoryRouter } = await import('react-router')

beforeEach(() => {
  lock.groups = []
  lock.grouped = false
})

const q = (sel: string) => document.querySelector(sel)

/** The three filter buttons of the all-campers bar, once it has loaded. */
async function allCampersButtons() {
  render(<AllCampersView />, { wrapper: createWrapper() })
  await waitFor(() => screen.getByRole('button', { name: /All Summer/i }), CAPTURE_WAIT)
  await waitFor(() => screen.getByRole('button', { name: /All Bunks/i }), CAPTURE_WAIT)
  return {
    session: screen.getByRole('button', { name: /All Summer/i }),
    sex: screen.getByRole('button', { name: /^All$/ }),
    bunk: screen.getByRole('button', { name: /All Bunks/i }),
  }
}

describe('plan 05 capture: AllCampersView and CampersView', () => {
  it('captures all-campers-filters', async () => {
    const b = await allCampersButtons()
    await capture('all-campers-filters', around(b.session, b.sex, b.bunk))
  })

  it('captures all-campers-session-open', async () => {
    const b = await allCampersButtons()
    fireEvent.click(b.session)
    await capture('all-campers-session-open', b.session.parentElement)
  })

  it('captures all-campers-sex-open', async () => {
    const b = await allCampersButtons()
    fireEvent.click(b.sex)
    await capture('all-campers-sex-open', b.sex.parentElement)
  })

  it('captures all-campers-bunk-open', async () => {
    const b = await allCampersButtons()
    fireEvent.click(b.bunk)
    await screen.findByRole('option', { name: 'B-1' }, CAPTURE_WAIT)
    await capture('all-campers-bunk-open', b.bunk.parentElement)
  })

  function campersView() {
    render(
      <MemoryRouter>
        <CampersView
          sessionId="pb-main"
          session={undefined as never}
          campers={CAMPERS as never}
          bunks={BUNKS as never}
        />
      </MemoryRouter>
    )
    return {
      sex: screen.getByRole('button', { name: /^All$/ }),
      bunk: screen.getByRole('button', { name: /All Bunks/i }),
    }
  }

  it('captures campers-view-filters', async () => {
    const b = campersView()
    await capture('campers-view-filters', around(b.sex, b.bunk))
  })

  it('captures campers-view-sex-open', async () => {
    const b = campersView()
    fireEvent.click(b.sex)
    await capture('campers-view-sex-open', b.sex.parentElement)
  })

  it('captures campers-view-bunk-open', async () => {
    const b = campersView()
    fireEvent.click(b.bunk)
    await capture('campers-view-bunk-open', b.bunk.parentElement)
  })
})

describe('plan 05 capture: ScenarioComparisonPage', () => {
  async function page() {
    renderCapture(
      <Routes>
        <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
      </Routes>,
      { route: '/summer/session/1000001/compare' }
    )
    const left = await screen.findByRole('button', { name: /Compare From/ }, CAPTURE_WAIT)
    const right = screen.getByRole('button', { name: /Compare To/ })
    // Scenarios arrive after the session resolves: open once, wait for them, close again.
    fireEvent.click(left)
    await screen.findByRole('option', { name: /Balanced Cabins v3/ }, CAPTURE_WAIT)
    fireEvent.click(left)
    // The panel leaves asynchronously; a resting fixture must not catch it mid-leave.
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull(), CAPTURE_WAIT)
    return { left, right }
  }

  it('captures scenario-compare-pickers', async () => {
    const p = await page()
    await capture('scenario-compare-pickers', around(p.left, p.right))
  })

  it('captures scenario-compare-left-open', async () => {
    const p = await page()
    fireEvent.click(p.left)
    await capture('scenario-compare-left-open', must(p.left.closest('div.w-full'), 'left listbox'))
  })

  it('captures scenario-compare-right-open', async () => {
    const p = await page()
    fireEvent.click(p.right)
    await capture(
      'scenario-compare-right-open',
      must(p.right.closest('div.w-full'), 'right listbox')
    )
  })
})

describe('plan 05 capture: SessionHeader scenario picker', () => {
  const session = {
    id: 's1',
    cm_id: 1001,
    name: 'Session 1',
    session_type: 'main',
    start_date: '',
    end_date: '',
    year: 2026,
  }
  function header(overrides: Record<string, unknown> = {}) {
    return render(
      <MemoryRouter>
        <SessionHeader
          session={session as never}
          allSessions={[session] as never}
          currentYear={2026}
          isProductionMode={false}
          currentScenario={{ id: 'sc1', name: 'Balanced Cabins v3' }}
          scenarios={
            [
              { id: 'sc1', name: 'Balanced Cabins v3' },
              { id: 'sc2', name: 'Strict Grades' },
            ] as never
          }
          scenarioLoading={false}
          isSolving={false}
          isApplyingResults={false}
          capturedScenarioId={null}
          onSessionChange={vi.fn()}
          onRunSolver={vi.fn()}
          respectLocks={false}
          onRespectLocksChange={vi.fn()}
          onShowClearDialog={vi.fn()}
          onShowNewScenarioModal={vi.fn()}
          onShowScenarioManagement={vi.fn()}
          onSelectScenario={vi.fn()}
          canManage
          {...overrides}
        />
      </MemoryRouter>
    )
  }

  it('captures session-header-scenario', async () => {
    // Solving with a captured scenario draws the pulse dot beside the button.
    header({ isSolving: true, capturedScenarioId: 'sc1' })
    const button = screen.getByRole('button', { name: /Balanced Cabins v3/ })
    await capture('session-header-scenario', button.parentElement)
  })

  it('captures session-header-scenario-open', async () => {
    header()
    const button = screen.getByRole('button', { name: /Balanced Cabins v3/ })
    fireEvent.click(button)
    await capture('session-header-scenario-open', button.parentElement)
  })
})

describe('plan 05 capture: LockGroupPanel add-member picker', () => {
  function panel() {
    lock.groups = [{ id: 'group-abc', name: 'The Lovins', color: '#ec4899' }]
    render(
      <LockGroupPanel
        isOpen
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedGroupId="group-abc"
        sessionCampers={[
          { id: 'pb-1', person_cm_id: 1000001, name: 'Emma Johnson' } as never,
          { id: 'pb-2', person_cm_id: 1000002, name: 'Liam Garcia' } as never,
        ]}
      />
    )
  }

  it('captures lock-group-add-member-open', async () => {
    panel()
    await userEvent.click(screen.getByRole('button', { name: /add member/i }))
    await capture('lock-group-add-member-open', q('[data-panel="lock-group-picker"]'))
  })

  it('captures lock-group-add-member-empty', async () => {
    lock.grouped = true
    panel()
    await userEvent.click(screen.getByRole('button', { name: /add member/i }))
    await capture('lock-group-add-member-empty', q('[data-panel="lock-group-picker"]'))
  })
})

describe('plan 05 capture: EditableRequestType', () => {
  it('captures request-type-cell', async () => {
    const view = render(<EditableRequestType value="bunk_with" onChange={vi.fn()} />)
    await capture('request-type-cell', view.container.firstElementChild)
  })

  it('captures request-type-cell-open', async () => {
    const view = render(<EditableRequestType value="bunk_with" onChange={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: /^Bunk With$/ }))
    await capture('request-type-cell-open', view.container.firstElementChild)
  })

  it('captures request-type-cell-disabled', async () => {
    const view = render(<EditableRequestType value="bunk_with" onChange={vi.fn()} disabled />)
    await capture('request-type-cell-disabled', view.container.firstElementChild)
  })
})
