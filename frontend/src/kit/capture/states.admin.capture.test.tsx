// Capture proof for family `state` (07a, commit A): admin / Manage spinners.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, it, vi } from 'vitest'

import { ConfigTab } from '../../components/admin/ConfigTab'
import { StatusIcon } from '../../components/admin/ConfigInputs'
import { RegistrationDatesConfig } from '../../components/admin/RegistrationDatesConfig'
import ProcessRequestOptions from '../../components/admin/ProcessRequestOptions'
import { SyncTab } from '../../components/admin/SyncTab'
import { SeasonRollForwardPanel } from '../../components/admin/lodging/SeasonRollForwardPanel'
import { WeekendStatusPanel } from '../../components/admin/lodging/WeekendStatusPanel'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { makeClient, renderCapture } from '../../test/captureStateHarness'
import { CAPTURE_WAIT } from './wait'

const noop = () => {}
const never = () => new Promise<never>(() => {})

// ---- ConfigTab
interface SolverQuery {
  data: unknown
  isLoading: boolean
  error: Error | null
}
const solver = vi.hoisted(
  (): {
    query: SolverQuery
    update: { isPending: boolean }
    reset: { isPending: boolean }
  } => ({
    query: { data: undefined, isLoading: false, error: null },
    update: { isPending: false },
    reset: { isPending: false },
  })
)
vi.mock('../../hooks/useSolverConfig', () => ({ useSolverConfig: () => solver.query }))
vi.mock('../../hooks/useSolverConfigMutation', () => ({
  useUpdateSolverConfig: () => ({ mutateAsync: vi.fn(), ...solver.update }),
  useResetSolverConfig: () => ({ mutateAsync: vi.fn(), ...solver.reset }),
}))
const SOLVER_DATA = {
  sections: [
    {
      id: 'test-section',
      name: 'Test Section',
      description: 'Test',
      configs: [
        {
          config_key: 'test_key',
          value: '10',
          description: 'A test config',
          metadata: {
            friendly_name: 'Test Setting',
            business_category: 'solver',
            component_type: 'number',
          },
        },
      ],
    },
  ],
}

// ---- RegistrationDatesConfig / lodging panels / roll-forward: pocketbase + fetch
const pbState = vi.hoisted(() => ({ getFullList: vi.fn() }))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    authStore: { token: '' },
    collection: () => ({
      getFullList: pbState.getFullList,
      create: () => new Promise(() => {}),
      update: () => new Promise(() => {}),
    }),
    autoCancellation: vi.fn(),
  },
}))
const fetchState = vi.hoisted((): { impl: (...args: unknown[]) => unknown } => ({
  impl: () => new Promise(() => {}),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: (...args: unknown[]) => fetchState.impl(...args),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

const weekend = vi.hoisted(
  (): {
    sessions: SolverQuery
    write: () => Promise<unknown>
  } => ({
    sessions: { data: undefined, isLoading: false, error: null },
    write: () => new Promise(() => {}),
  })
)
vi.mock('../../hooks/useWeekendRoster', () => ({ useWeekendSessions: () => weekend.sessions }))
vi.mock('../../services/lodgingCrud', () => ({
  setWeekendSessionStatus: () => weekend.write(),
}))

// ---- SyncTab: every hook is a mutable record
const sync = vi.hoisted((): { status: unknown } => ({ status: undefined }))
const syncPending = vi.hoisted((): { map: Record<string, boolean> } => ({ map: {} }))
const mut = (key: string) => ({ mutate: () => {}, isPending: syncPending.map[key] ?? false })
vi.mock('../../hooks/useSyncCompletionToasts', () => ({
  useSyncCompletionToasts: () => sync.status,
}))
vi.mock('../../components/admin/SessionLineageAuditLine', () => ({
  SessionLineageAuditLine: () => null,
}))
vi.mock('../../hooks/useRunIndividualSync', () => ({
  useRunIndividualSync: () => mut('individual'),
}))
vi.mock('../../hooks/useRunOnDemandSync', () => ({ useRunOnDemandSync: () => mut('ondemand') }))
vi.mock('../../hooks/useUnifiedSync', () => ({ useUnifiedSync: () => mut('unified') }))
vi.mock('../../hooks/useProcessRequests', () => ({ useProcessRequests: () => mut('process') }))
vi.mock('../../hooks/useFamilyCampDerivedSync', () => ({
  useFamilyCampDerivedSync: () => mut('x1'),
}))
vi.mock('../../hooks/useLodgingAssignmentsSync', () => ({
  useLodgingAssignmentsSync: () => mut('x2'),
}))
vi.mock('../../hooks/useStaffSkillsSync', () => ({ useStaffSkillsSync: () => mut('x3') }))
vi.mock('../../hooks/useFinancialAidApplicationsSync', () => ({
  useFinancialAidApplicationsSync: () => mut('x4'),
}))
vi.mock('../../hooks/useAidPostingsSync', () => ({ useAidPostingsSync: () => mut('x5') }))
vi.mock('../../hooks/useHouseholdDemographicsSync', () => ({
  useHouseholdDemographicsSync: () => mut('x6'),
}))
vi.mock('../../hooks/useCamperDietarySync', () => ({ useCamperDietarySync: () => mut('x7') }))
vi.mock('../../hooks/useCamperTransportationSync', () => ({
  useCamperTransportationSync: () => mut('x8'),
}))
vi.mock('../../hooks/useQuestRegistrationsSync', () => ({
  useQuestRegistrationsSync: () => mut('x9'),
}))
vi.mock('../../hooks/useStaffApplicationsSync', () => ({
  useStaffApplicationsSync: () => mut('x10'),
}))
vi.mock('../../hooks/useStaffVehicleInfoSync', () => ({
  useStaffVehicleInfoSync: () => mut('x11'),
}))
vi.mock('../../hooks/useCancelQueuedSync', () => ({
  useCancelQueuedSync: () => mut('cancelQueued'),
}))
vi.mock('../../hooks/useCancelRunningSync', () => ({
  useCancelRunningSync: () => mut('cancelRunning'),
}))
vi.mock('../../hooks/useRunPhaseSync', () => ({ useRunPhaseSync: () => mut('phase') }))
vi.mock('../../hooks/useSyncPhasesAPI', () => ({ useSyncPhasesAPI: () => ({ data: undefined }) }))

beforeEach(() => {
  solver.query = { data: SOLVER_DATA, isLoading: false, error: null }
  solver.update = { isPending: false }
  solver.reset = { isPending: false }
  pbState.getFullList.mockReset().mockResolvedValue([])
  fetchState.impl = never
  weekend.sessions = { data: undefined, isLoading: false, error: null }
  sync.status = { status: 'idle' }
  syncPending.map = {}
})

describe('state capture: ConfigTab', () => {
  it('ConfigTab loading', () => {
    solver.query = { data: undefined, isLoading: true, error: null }
    const { container } = renderCapture(<ConfigTab />, { route: '/manage/config/solver' })
    expectFixture('state', 'config-tab-loading', normalisedHtml(container))
  })
  it('ConfigTab reset pending', () => {
    solver.reset = { isPending: true }
    renderCapture(<ConfigTab />, { route: '/manage/config/solver' })
    const btn = screen.getByTitle('Reset all settings to factory defaults')
    expectFixture('state', 'config-tab-reset-pending', normalisedOuterHtml(btn))
  })
  it('ConfigTab saving', () => {
    solver.update = { isPending: true }
    renderCapture(<ConfigTab />, { route: '/manage/config/solver' })
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '12' } })
    const btn = screen.getByRole('button', { name: /saving/i })
    expectFixture('state', 'config-tab-saving', normalisedOuterHtml(btn))
  })
  it('StatusIcon running', () => {
    const { container } = renderCapture(<StatusIcon status="running" />)
    expectFixture('state', 'config-inputs-status-icon-running', normalisedHtml(container))
  })
})

describe('state capture: registration dates', () => {
  it('RegistrationDatesConfig loading', () => {
    pbState.getFullList.mockReturnValue(never())
    renderCapture(<RegistrationDatesConfig />, { client: makeClient() })
    const el = screen.getByText('Loading registration dates...')
    expectFixture(
      'state',
      'registration-dates-config-loading',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
  it('RegistrationDatesConfig saving', async () => {
    renderCapture(<RegistrationDatesConfig />)
    const priority = await screen.findByLabelText(/priority/i, undefined, CAPTURE_WAIT)
    fireEvent.change(priority, { target: { value: '2025-11-10' } })
    await userEvent.click(screen.getByRole('button', { name: /save dates/i }))
    const btn = await screen.findByRole('button', { name: /saving/i }, CAPTURE_WAIT)
    expectFixture('state', 'registration-dates-config-saving', normalisedOuterHtml(btn))
  })
})

describe('state capture: process options and lodging panels', () => {
  it('ProcessRequestOptions processing', () => {
    renderCapture(<ProcessRequestOptions isOpen onClose={noop} onSubmit={noop} isProcessing />)
    const btn = screen.getByRole('button', { name: /processing/i })
    expectFixture('state', 'process-request-options-processing', normalisedOuterHtml(btn))
  })
  it('WeekendStatusPanel pending', async () => {
    weekend.sessions = {
      data: {
        year: 2026,
        sessions: [
          {
            session_id: 'sess_2',
            session_cm_id: 1000002,
            name: "Women's Weekend",
            session_type: 'adult',
            start_date: '2026-10-15 07:00:00.000Z',
            end_date: '2026-10-18 07:00:00.000Z',
            status: 'active',
          },
        ],
      },
      isLoading: false,
      error: null,
    }
    renderCapture(<WeekendStatusPanel />)
    await userEvent.click(screen.getByRole('button', { name: /cancel Women's Weekend/i }))
    const btn = await screen.findByRole('button', { name: /cancel Women's Weekend/i }, CAPTURE_WAIT)
    await waitFor(() => {
      if (!btn.querySelector('.animate-spin')) throw new Error('not pending yet')
    }, CAPTURE_WAIT)
    expectFixture('state', 'weekend-status-panel-pending', normalisedOuterHtml(btn))
  })
  it('SeasonRollForwardPanel carrying forward', async () => {
    const plan = {
      from_year: 2026,
      to_year: 2027,
      areas_to_create: 1,
      units_to_create: 2,
      areas_present: 0,
      units_present: 0,
      unit_codes: ['A-1', 'A-2'],
      skipped_codes: [],
    }
    fetchState.impl = (_url: unknown, init?: unknown) =>
      (init as RequestInit | undefined)?.method === 'POST'
        ? never()
        : Promise.resolve({ ok: true, json: () => Promise.resolve(plan) })
    renderCapture(<SeasonRollForwardPanel />)
    await userEvent.click(
      await screen.findByRole('button', { name: /carry 3 forward/i }, CAPTURE_WAIT)
    )
    const btn = await screen.findByRole('button', { name: /carrying forward/i }, CAPTURE_WAIT)
    expectFixture('state', 'season-roll-forward-panel-applying', normalisedOuterHtml(btn))
  })
})

describe('state capture: sync tab', () => {
  it('SyncTab loading', () => {
    sync.status = undefined
    const { container } = renderCapture(<SyncTab />)
    expectFixture('state', 'sync-tab-loading', normalisedHtml(container))
  })

  function card(name: string, selector = 'div'): HTMLElement {
    for (const heading of screen.getAllByText(name, { selector })) {
      const el = heading.closest('.flex.flex-col.rounded-xl')
      if (el) return el as HTMLElement
    }
    throw new Error(`no card for ${name}`)
  }

  it('SyncTab running cards and chips', async () => {
    sync.status = {
      status: 'idle',
      persons: { status: 'running', year: 2027 },
      process_requests: { status: 'running', year: 2027 },
      staff_lookups: { status: 'running' },
    }
    const { container } = renderCapture(<SyncTab />)
    await userEvent.click(screen.getByText('Global Definitions'))
    for (const [slug, name, selector] of [
      ['process-requests-run', 'Process Requests', 'div'],
      ['generic-run', 'Persons', 'div'],
      ['global-run', 'Staff Lookups', 'span'],
    ] as const) {
      const btn = within(card(name, selector))
        .getAllByRole('button')
        .find((b) => b.querySelector('.animate-spin'))
      if (!btn) throw new Error(`no spinner button in ${name}`)
      expectFixture('state', `sync-tab-${slug}`, normalisedOuterHtml(btn))
    }
    const chip = container.querySelector('.from-forest-100') as Element
    expectFixture('state', 'sync-tab-running-chip', normalisedOuterHtml(chip))
  })

  it('SyncTab full-mode starting and cancelling', () => {
    sync.status = { status: 'idle', _daily_sync_running: true }
    syncPending.map = { unified: true, cancelRunning: true }
    renderCapture(<SyncTab />)
    expectFixture(
      'state',
      'sync-tab-cancel-pending',
      normalisedOuterHtml(screen.getByTitle('Cancel the currently running sync'))
    )
    expectFixture(
      'state',
      'sync-tab-run-sync-starting',
      normalisedOuterHtml(screen.getByRole('button', { name: /starting/i }))
    )
  })

  it('SyncTab phase-mode starting and phase header', async () => {
    renderCapture(<SyncTab />)
    await userEvent.click(screen.getByRole('button', { name: /^phase/i }))
    // Mode buttons lock while a phase run is pending, so the run goes pending after the switch;
    // toggling a checkbox re-renders the tab against the new mock value.
    syncPending.map = { phase: true }
    fireEvent.click(screen.getAllByRole('checkbox')[0] as HTMLElement)
    expectFixture(
      'state',
      'sync-tab-phase-starting',
      normalisedOuterHtml(screen.getByRole('button', { name: /starting/i }))
    )
    const header = screen.getAllByRole('button', { name: /^run phase/i })[0] as HTMLElement
    expectFixture('state', 'sync-tab-phase-header-run', normalisedOuterHtml(header))
  })
})
