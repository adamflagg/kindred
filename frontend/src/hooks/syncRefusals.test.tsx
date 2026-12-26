/**
 * What staff read when the server refuses a sync button.
 *
 * Nothing here fakes the error's shape: a real PocketBase client gets a real HTTP answer, because
 * a hand-made `response.data.error` is how the buttons came to read "Something went wrong." while
 * their tests passed. The sync routes answer `{ error: "..." }` (pocketbase/sync/api.go);
 * PocketBase's own refusals (sign-in, permission) answer `{ data: {}, message: "...", status }`.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import toast from 'react-hot-toast'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { useAidPostingsSync } from './useAidPostingsSync'
import { useCamperDietarySync } from './useCamperDietarySync'
import { useCamperTransportationSync } from './useCamperTransportationSync'
import { useCancelQueuedSync } from './useCancelQueuedSync'
import { useCancelRunningSync } from './useCancelRunningSync'
import { useFamilyCampDerivedSync } from './useFamilyCampDerivedSync'
import { useFinancialAidApplicationsSync } from './useFinancialAidApplicationsSync'
import { useHouseholdDemographicsSync } from './useHouseholdDemographicsSync'
import { useLodgingAssignmentsSync } from './useLodgingAssignmentsSync'
import { useProcessRequests } from './useProcessRequests'
import { useQuestRegistrationsSync } from './useQuestRegistrationsSync'
import { useRunIndividualSync } from './useRunIndividualSync'
import { useRunOnDemandSync } from './useRunOnDemandSync'
import { useRunPhaseSync } from './useRunPhaseSync'
import { useStaffApplicationsSync } from './useStaffApplicationsSync'
import { useStaffSkillsSync } from './useStaffSkillsSync'
import { useMultiWorkbookExport } from './useSheetsWorkbooks'
import { useStaffVehicleInfoSync } from './useStaffVehicleInfoSync'
import { useUnifiedSync } from './useUnifiedSync'
import { YEAR_SYNC_TYPES } from '../components/admin/syncTypes'

vi.mock('../lib/pocketbase', async () => {
  const { default: PocketBase } = await import('pocketbase')
  return { pb: new PocketBase('http://kindred.test') }
})
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))

/** Every hook below, as a press that needs no arguments. */
type Press = () => { mutateAsync: () => Promise<unknown> }

function press<T>(useHook: () => { mutateAsync: (vars: T) => Promise<unknown> }, vars: T): Press {
  return function usePress() {
    const { mutateAsync } = useHook()
    return { mutateAsync: () => mutateAsync(vars) }
  }
}

const YEAR = 2027
const processRequests = press(useProcessRequests, {
  session: 'all',
  sessionLabel: 'All sessions',
  sourceFields: [],
  limit: undefined,
  forceReprocess: true,
  debug: false,
  trace: false,
  collectTraces: false,
})
const runCard = (syncType: string) => press(useRunIndividualSync, { syncType, year: YEAR })
const runPhase = press(useRunPhaseSync, { year: 2023, phase: 'source' })
const runAll = press(useUnifiedSync, { year: YEAR, service: 'all' })

let answer: { status: number; body: string }

function refuseWith(status: number, body: unknown) {
  answer = { status, body: typeof body === 'string' ? body : JSON.stringify(body) }
}

async function pressIt(usePress: Press) {
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => usePress(), { wrapper })
  await act(async () => {
    await result.current.mutateAsync().catch(() => undefined)
  })
}

async function toastAfter(usePress: Press): Promise<string> {
  await pressIt(usePress)
  const calls = (toast.error as Mock).mock.calls
  expect(calls).toHaveLength(1)
  return calls[0]?.[0] as string
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response(answer.body, {
          status: answer.status,
          headers: { 'content-type': 'application/json' },
        })
      )
    )
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const BUTTONS: Array<[string, Press]> = [
  ['Aid Ledger', press(useAidPostingsSync, YEAR)],
  ['Camper Dietary', press(useCamperDietarySync, YEAR)],
  ['Camper Transportation', press(useCamperTransportationSync, YEAR)],
  ['Weekend Programs', press(useFamilyCampDerivedSync, YEAR)],
  ['FA Applications', press(useFinancialAidApplicationsSync, YEAR)],
  ['Household Demographics', press(useHouseholdDemographicsSync, YEAR)],
  ['Lodging Assignments', press(useLodgingAssignmentsSync, YEAR)],
  ['Quest Registrations', press(useQuestRegistrationsSync, YEAR)],
  ['Staff Applications', press(useStaffApplicationsSync, YEAR)],
  ['Staff Skills', press(useStaffSkillsSync, YEAR)],
  ['Staff Vehicle Info', press(useStaffVehicleInfoSync, YEAR)],
  ['a card with no hook of its own', runCard('persons')],
  ['the custom values cards', press(useRunOnDemandSync, { syncType: 'person_custom_values' })],
  ['Process Requests', processRequests],
  ['Run Phase', runPhase],
  ['Run Sync', runAll],
  ['Export on the Sheets tab', press(useMultiWorkbookExport, {})],
  ['cancel a waiting sync', press(useCancelQueuedSync, 'q1')],
  ['cancel the running sync', press(useCancelRunningSync, undefined)],
]

describe('a refused sync button', () => {
  it.each(BUTTONS)('%s says the reason the server gave', async (_name, usePress) => {
    refuseWith(400, { error: 'Google Sheets export is not enabled' })
    expect(await toastAfter(usePress)).toContain('Google Sheets export is not enabled')
  })

  it.each(BUTTONS)('%s keeps "Something went wrong." when there is no reason', async (_n, p) => {
    refuseWith(502, '<html>Bad Gateway</html>')
    expect(await toastAfter(p)).toContain('Something went wrong.')
  })
})

describe('a sync that is already running', () => {
  it.each<[string, string, Press]>([
    ['Sync already in progress', 'Persons sync is already running.', runCard('persons')],
    [
      'sync already in progress: person_custom_values',
      'Person CV sync is already running.',
      press(useRunOnDemandSync, { syncType: 'person_custom_values' }),
    ],
    [
      'sync already in progress: process_requests',
      'Process Requests sync is already running.',
      processRequests,
    ],
    [
      'Staff skills sync already in progress',
      'Staff Skills sync is already running.',
      press(useStaffSkillsSync, YEAR),
    ],
    [
      'Multi-workbook export already in progress',
      'Sheets Export sync is already running.',
      runCard('multi_workbook_export'),
    ],
    [
      'Multi-workbook export already in progress',
      'Sheets Export sync is already running.',
      press(useMultiWorkbookExport, {}),
    ],
  ])('%s reads as: %s', async (error, shown, usePress) => {
    refuseWith(409, { error, status: 'running' })
    expect(await toastAfter(usePress)).toBe(shown)
  })
})

// Every button whose press runs one job, by that job's id.
const JOB_BUTTONS: Array<[string, Press]> = [
  ['aid_postings', press(useAidPostingsSync, YEAR)],
  ['camper_dietary', press(useCamperDietarySync, YEAR)],
  ['camper_transportation', press(useCamperTransportationSync, YEAR)],
  ['family_camp_derived', press(useFamilyCampDerivedSync, YEAR)],
  ['financial_aid_applications', press(useFinancialAidApplicationsSync, YEAR)],
  ['household_demographics', press(useHouseholdDemographicsSync, YEAR)],
  ['lodging_assignments', press(useLodgingAssignmentsSync, YEAR)],
  ['quest_registrations', press(useQuestRegistrationsSync, YEAR)],
  ['staff_applications', press(useStaffApplicationsSync, YEAR)],
  ['staff_skills', press(useStaffSkillsSync, YEAR)],
  ['staff_vehicle_info', press(useStaffVehicleInfoSync, YEAR)],
  ['bunk_assignments', runCard('bunk_assignments')],
  ['financial_transactions', runCard('financial_transactions')],
  ['household_custom_values', press(useRunOnDemandSync, { syncType: 'household_custom_values' })],
  ['process_requests', processRequests],
  ['multi_workbook_export', press(useMultiWorkbookExport, {})],
]

describe("a message calls the job by its card's name", () => {
  const cardName = (id: string) => YEAR_SYNC_TYPES.find((type) => type.id === id)?.name

  it.each(JOB_BUTTONS)('%s, when it is already running', async (id, usePress) => {
    refuseWith(409, { error: 'Sync already in progress' })
    expect(await toastAfter(usePress)).toBe(`${cardName(id)} sync is already running.`)
  })

  it('on a card with a hook of its own, when the job starts', async () => {
    answer = { status: 200, body: JSON.stringify({ status: 'started' }) }
    await pressIt(press(useFamilyCampDerivedSync, YEAR))
    expect((toast as unknown as Mock).mock.calls[0]?.[0]).toBe('Weekend Programs sync started')
  })

  it('on the Sheets tab, when the export starts', async () => {
    answer = { status: 200, body: JSON.stringify({ status: 'started' }) }
    await pressIt(press(useMultiWorkbookExport, {}))
    expect((toast as unknown as Mock).mock.calls[0]?.[0]).toBe('Sheets Export sync started')
  })
})

describe('the words around the reason', () => {
  it('says why a season outside the synced two is refused', async () => {
    refuseWith(400, {
      error:
        'invalid year parameter "2024": a staff-triggered sync covers the synced seasons 2027 and 2026',
    })
    expect(await toastAfter(runCard('persons'))).toBe(
      'This sync runs only for 2027 and 2026, not 2024.'
    )
  })

  it("keeps the server's own words in the console when staff read others", async () => {
    const sent = 'CAMPMINDER_SEASON_ID invalid: "abc": strconv.Atoi: parsing "abc": invalid syntax'
    refuseWith(500, { error: sent })
    expect(await toastAfter(runCard('persons'))).not.toContain('CAMPMINDER_SEASON_ID')
    expect(console.warn).toHaveBeenCalledExactlyOnceWith('Sync refused:', sent)
  })

  it('logs nothing when staff read what the server said', async () => {
    refuseWith(400, { error: 'Google Sheets export is not enabled' })
    await toastAfter(runCard('persons'))
    expect(console.warn).not.toHaveBeenCalled()
  })

  it("reads PocketBase's own refusal, which has no `error`", async () => {
    refuseWith(403, { data: {}, message: 'Permission required: bunking.manage.', status: 403 })
    expect(await toastAfter(runCard('persons'))).toBe("You don't have permission to do this.")
  })

  it("names the job as its card does on Run Sync, not by the job's id", async () => {
    refuseWith(400, { error: 'Google Sheets export is not enabled' })
    const usePress = press(useUnifiedSync, { year: YEAR, service: 'multi_workbook_export' })
    expect(await toastAfter(usePress)).toBe(
      'Failed to start sync for 2027 - Sheets Export: Google Sheets export is not enabled'
    )
    expect((toast as unknown as Mock).mock.calls[0]?.[0]).toBe(
      'Starting sync for 2027 - Sheets Export...'
    )
  })
})
