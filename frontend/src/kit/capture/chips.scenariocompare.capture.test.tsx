// Capture proof for family `chip` (03b, commit A): the verdict chips in the scenario compare modal.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import { ScenarioCompareModal } from '../../components/weekend/ScenarioCompareModal'
import type { ScenarioCompare } from '../../types/lodging'
import { expectFixture } from './fixture'
import { settled } from './pickerHelpers'
import { normalisedHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const mockFetchWithAuth = vi.fn()
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetchWithAuth,
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

vi.mock('../../hooks/useSyncStatusAPI', () => ({
  useSyncStatusAPI: () => ({
    data: { lodging_assignments: { status: 'success', end_time: '2026-07-01T12:00:00Z' } },
  }),
}))

vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendRoster: () => ({ data: undefined }),
}))

const COMPARE: ScenarioCompare = {
  year: 2026,
  session_cm_id: 1309001,
  scenario: 'scn_1',
  session_name: 'Family Weekend One',
  counts: { match: 2, both_unassigned: 1, conflict: 1, add: 1, remove: 1 },
  parties: [
    {
      grain: 'household',
      household_cm_id: 101,
      person_cm_id: 0,
      display_name: 'The Johnson Family',
      cls: 'match',
      both_unassigned: false,
      scenario_unit_label: 'Alpha 1',
      scenario_unit_codes: ['alpha-1'],
      mirror_unit_label: 'Alpha 1',
      mirror_unit_codes: ['alpha-1'],
    },
    {
      grain: 'household',
      household_cm_id: 102,
      person_cm_id: 0,
      display_name: 'The Garcia Family',
      cls: 'match',
      both_unassigned: false,
      scenario_unit_label: 'Alpha 2',
      scenario_unit_codes: ['alpha-2'],
      mirror_unit_label: 'Alpha 2',
      mirror_unit_codes: ['alpha-2'],
    },
    {
      grain: 'household',
      household_cm_id: 103,
      person_cm_id: 0,
      display_name: 'The Chen Family',
      cls: 'match',
      both_unassigned: true,
      scenario_unit_label: '',
      scenario_unit_codes: [],
      mirror_unit_label: '',
      mirror_unit_codes: [],
    },
    {
      grain: 'household',
      household_cm_id: 104,
      person_cm_id: 0,
      display_name: 'The Okafor Family',
      children: [
        { person_cm_id: 941, display_name: 'Rowan Okafor', last_name: 'Okafor', age: 9.4 },
        { person_cm_id: 942, display_name: 'Wren Okafor', last_name: 'Okafor', age: 6.1 },
      ],
      cls: 'conflict',
      both_unassigned: false,
      scenario_unit_label: 'Beta 1 + Beta 2',
      scenario_unit_codes: ['beta-1', 'beta-2'],
      mirror_unit_label: 'Beta 1',
      mirror_unit_codes: ['beta-1'],
    },
    {
      grain: 'household',
      household_cm_id: 105,
      person_cm_id: 0,
      display_name: 'The Novak Family',
      cls: 'add',
      both_unassigned: false,
      scenario_unit_label: 'Beta 3',
      scenario_unit_codes: ['beta-3'],
      mirror_unit_label: '',
      mirror_unit_codes: [],
    },
    {
      grain: 'household',
      household_cm_id: 106,
      person_cm_id: 0,
      display_name: 'The Ferraro Family',
      cls: 'remove',
      both_unassigned: false,
      scenario_unit_label: '',
      scenario_unit_codes: [],
      mirror_unit_label: 'Alpha 3',
      mirror_unit_codes: ['alpha-3'],
    },
  ],
  write_ins: [
    {
      key: 'gamma-1',
      label: 'Gamma 1',
      cls: 'add',
      live: [],
      draft: [
        {
          unit_id: 'g1',
          unit_code: 'gamma-1',
          unit_name: 'Gamma 1',
          occupant_name: 'Abara',
          note: '',
          party_size: 4,
        },
      ],
    },
    {
      key: 'gamma-2',
      label: 'Gamma 2',
      cls: 'match',
      live: [
        {
          unit_id: 'g2',
          unit_code: 'gamma-2',
          unit_name: 'Gamma 2',
          occupant_name: 'Delacroix',
          note: '',
          party_size: null,
        },
      ],
      draft: [
        {
          unit_id: 'g2',
          unit_code: 'gamma-2',
          unit_name: 'Gamma 2',
          occupant_name: 'Delacroix',
          note: '',
          party_size: null,
        },
      ],
    },
  ],
}

describe('chip capture 03b: scenario compare modal', () => {
  it('components/weekend/ScenarioCompareModal.tsx:357 every verdict, party and building rows', async () => {
    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(COMPARE),
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <ScenarioCompareModal
          year={2026}
          sessionCmId={1309001}
          scenario="scn_1"
          isOpen
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    )
    await screen.findAllByTestId('compare-difference-row', undefined, CAPTURE_WAIT)
    await userEvent.click(screen.getByRole('button', { name: /3 matching famil/i }))
    await userEvent.click(screen.getByRole('button', { name: /1 matching write-in/i }))
    // The modal's enter transition is still running when the rows appear; its attributes
    // (data-enter, data-transition) and classes are in the DOM until Headless UI finishes it.
    // The fixture is the resting state, so wait for it instead of racing it.
    await settled(document.body)
    expectFixture('chip', 'scenario-compare-modal-verdicts', normalisedHtml(document.body))
  })
})
