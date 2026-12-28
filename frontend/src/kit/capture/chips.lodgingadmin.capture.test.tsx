// Capture proof for family `chip` (03b, commit A): Manage › Family Camp Lodging chips.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'

import { AliasUnitPicker } from '../../components/admin/lodging/AliasUnitPicker'
import { JotformFormCard } from '../../components/admin/lodging/JotformFormCard'
import { JotformQueue } from '../../components/admin/lodging/JotformQueue'
import { SessionAttributionRow } from '../../components/admin/lodging/SessionAttributionRow'
import { UnitAreaGroup } from '../../components/admin/lodging/UnitAreaGroup'
import { WeekendStatusPanel } from '../../components/admin/lodging/WeekendStatusPanel'
import type { AreaGroup } from '../../components/admin/lodging/unitSort'
import { CabinWeekendModal } from '../../components/weekend/CabinWeekendModal'
import type { SessionAttributionQueueItem } from '../../hooks/useSessionAttributionQueue'
import type { LodgingAreaRecord, LodgingUnitRecord } from '../../types/lodging'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

const act = { mutate: vi.fn(), isPending: false }
const queue = { data: undefined as unknown, isLoading: false, error: null as Error | null }
vi.mock('../../hooks/useJotformAdmin', () => ({
  useJotformWeekendQueue: () => queue,
  useJotformSubmissionAction: () => act,
  useSaveJotformForm: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useJotformPull: () => ({ pull: vi.fn(), isPulling: false }),
}))

vi.mock('../../services/lodgingCrud', () => ({
  setWeekendSessionStatus: vi.fn(),
}))

vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn(), isYearReady: true }),
}))

const sessionsQuery = { data: undefined as unknown, isLoading: false, error: null as Error | null }
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSessions: () => sessionsQuery,
}))

const useSessionAttributionQueue = vi.fn()
vi.mock('../../hooks/useSessionAttributionQueue', () => ({
  useSessionAttributionQueue: (...args: unknown[]) => useSessionAttributionQueue(...args),
}))

const SESSION = 1000002

beforeEach(() => {
  sessionsQuery.data = {
    year: 2026,
    sessions: [
      {
        session_id: 'sess_1',
        session_cm_id: 1000001,
        name: 'Family Camp 1',
        session_type: 'family',
        start_date: '2026-05-22 07:00:00.000Z',
        end_date: '2026-05-25 07:00:00.000Z',
        status: 'active',
      },
      {
        session_id: 'sess_2',
        session_cm_id: 1000002,
        name: "Women's Weekend",
        session_type: 'adult',
        start_date: '2026-10-15 07:00:00.000Z',
        end_date: '2026-10-18 07:00:00.000Z',
        status: 'cancelled',
      },
    ],
  }
  queue.data = {
    year: 2026,
    session_cm_id: SESSION,
    unmatched: [],
    resolved: [],
    write_in_options: [],
    duplicates: [
      {
        person_cm_id: 1000004,
        guest_name: 'Olivia Chen',
        session_cm_id: SESSION,
        change_kind: 'identical',
        submissions: [],
      },
      {
        person_cm_id: 1000005,
        guest_name: 'Emma Johnson',
        session_cm_id: SESSION,
        change_kind: 'list',
        submissions: [],
      },
      {
        person_cm_id: 1000006,
        guest_name: 'Liam Garcia',
        session_cm_id: SESSION,
        change_kind: 'prose',
        submissions: [],
      },
    ],
    guests: [],
  }
})

function area(id: string, name: string, sortOrder: number): LodgingAreaRecord {
  return { id, name, code: id, map_x: 0, map_y: 0, sort_order: sortOrder }
}

const NORTH = area('ar_n', 'North Field', 1)

function unit(
  id: string,
  name: string,
  over: Partial<LodgingUnitRecord> & {
    areaRecord?: LodgingAreaRecord
    parent?: LodgingUnitRecord
  } = {}
): LodgingUnitRecord {
  const { areaRecord = NORTH, parent, ...rest } = over
  return {
    id,
    name,
    code: id,
    area: areaRecord.id,
    parent_unit: parent?.id ?? '',
    sleeps: 0,
    beds: null,
    bathroom: '',
    inventory_class: 'family_pool',
    is_confirmed: true,
    is_active: true,
    is_container: false,
    expand: { area: areaRecord, ...(parent ? { parent_unit: parent } : {}) },
    ...rest,
  } as LodgingUnitRecord
}

function attributionItem(
  over: Partial<SessionAttributionQueueItem> = {}
): SessionAttributionQueueItem {
  return {
    id: 'q1',
    rawValue: 'Willow 1',
    sourceField: 'Family Camp Cabin',
    householdCmId: 2000001,
    personCmId: 0,
    occurrences: 3,
    firstSeen: '2026-08-18 00:00:00.000Z',
    lastSeen: '2026-08-23 00:00:00.000Z',
    resolvedUnitNames: ['Willow 1'],
    candidates: [
      {
        sessionCmId: 940000010,
        short: 'Family Camp 2',
        dateRange: 'Aug 20–23, 2026',
        isSuggested: true,
      },
      {
        sessionCmId: 940000012,
        short: 'Family Camp 6',
        dateRange: 'Sep 24–27, 2026',
        isSuggested: false,
      },
    ],
    isStale: false,
    ...over,
  }
}

function PickerHarness({ initial }: { initial: string[] }) {
  const [selected, setSelected] = useState(initial)
  const lodge = unit('lodge', 'Pine Lodge', { is_container: true })
  return (
    <AliasUnitPicker
      units={[unit('n1', 'Cabin 1'), lodge, unit('l1', 'Upstairs', { parent: lodge })]}
      selected={selected}
      onChange={setSelected}
    />
  )
}

describe('chip capture 03b: lodging admin', () => {
  it('components/admin/lodging/WeekendStatusPanel.tsx:148 cancelled and running', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={client}>
        <WeekendStatusPanel />
      </QueryClientProvider>
    )
    expectFixture('chip', 'weekend-status-panel-cancelled-running', normalisedHtml(container))
  })

  it('components/admin/lodging/UnitAreaGroup.tsx:77 count, building, inactive, unconfirmed', () => {
    const lodge = unit('lodge', 'Pine Lodge', { is_container: true, sleeps: 12 })
    const group: AreaGroup = {
      areaId: NORTH.id,
      areaName: NORTH.name,
      sortOrder: 1,
      units: [
        lodge,
        unit('l1', 'Upstairs', { parent: lodge, is_confirmed: false }),
        unit('n1', 'Cabin 1', { is_active: false }),
      ],
    }
    const { container } = render(
      <table>
        <UnitAreaGroup
          group={group}
          sort={{ field: 'name', desc: false }}
          isCollapsed={false}
          selected={new Set()}
          onToggleCollapse={() => {}}
          onToggleSelect={() => {}}
          onEdit={() => {}}
          onConfirm={() => {}}
          onDeactivate={() => {}}
        />
      </table>
    )
    expectFixture('chip', 'unit-area-group-rows', normalisedHtml(container))
  })

  it('components/admin/lodging/JotformQueue.tsx:378 identical, changed list, changed prose', () => {
    const { container } = render(<JotformQueue year={2026} sessionCmId={SESSION} scenario="" />)
    expectFixture('chip', 'jotform-queue-change-pills', normalisedHtml(container))
  })

  it('components/admin/lodging/JotformFormCard.tsx:64 flag, source and submissions', () => {
    const { container } = render(
      <JotformFormCard
        year={2026}
        row={{
          session_cm_id: SESSION,
          session_name: "Women's Weekend",
          form_id: '260000000000001',
          form_title: 'Weekend 2026',
          enabled: true,
          submission_count: 7,
          questions: [
            { question_id: '3', text: 'Parent name' },
            { question_id: '4', text: 'Camper name' },
          ],
          field_map: { first_name: '3', last_name: '4', cpap: '3' },
          field_map_meta: {
            first_name: { question_id: '3', source: 'staff', flag: null },
            last_name: { question_id: '4', source: 'carried', flag: null },
            cpap: { question_id: '3', source: 'guessed', flag: 'wording_changed' },
          },
        }}
      />
    )
    expectFixture('chip', 'jotform-form-card-badges', normalisedHtml(container))
  })

  it('components/admin/lodging/SessionAttributionRow.tsx:160 outdated, best guess, not yet', () => {
    const { container } = render(
      <SessionAttributionRow
        item={attributionItem({ isStale: true })}
        onConfirm={vi.fn()}
        isConfirming={false}
      />
    )
    expectFixture('chip', 'session-attribution-row-pills', normalisedHtml(container))
  })

  it('components/admin/lodging/AliasUnitPicker.tsx:133 two selected units', () => {
    const { container } = render(<PickerHarness initial={['n1', 'l1']} />)
    expectFixture('chip', 'alias-unit-picker-two-selected', normalisedHtml(container))
  })

  it('components/admin/lodging/AliasUnitPicker.tsx:225 empty and one selected', async () => {
    const empty = render(<PickerHarness initial={[]} />)
    const emptyHtml = normalisedHtml(empty.container)
    empty.unmount()
    const one = render(<PickerHarness initial={['n1']} />)
    await userEvent.click(screen.getByRole('searchbox', { name: 'Search units' }))
    expectFixture('chip', 'alias-unit-picker-empty', emptyHtml)
    expectFixture('chip', 'alias-unit-picker-one-selected', normalisedHtml(one.container))
  })

  it('components/weekend/CabinWeekendModal.tsx:155 two items', () => {
    useSessionAttributionQueue.mockReturnValue({
      isLoading: false,
      error: null,
      data: [
        attributionItem(),
        attributionItem({
          id: 'q2',
          rawValue: 'Ridge 4',
          householdCmId: 2000002,
          candidates: [
            { sessionCmId: 940000012, short: 'FC6', dateRange: '', isSuggested: true },
            { sessionCmId: 940000013, short: 'FC8', dateRange: '', isSuggested: false },
          ],
        }),
      ],
      confirm: vi.fn(),
      isConfirming: false,
    })
    render(
      <MemoryRouter>
        <CabinWeekendModal isOpen onClose={vi.fn()} weekendCmId={940000010} weekendLabel="FC2" />
      </MemoryRouter>
    )
    expectFixture('chip', 'cabin-weekend-modal-two-items', normalisedHtml(document.body))
  })
})
