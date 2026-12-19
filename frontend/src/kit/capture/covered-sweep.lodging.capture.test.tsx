// Capture proof for family `button` (12a, commit A): the lodging admin's action links and outline
// buttons, plus the Camperships grid's Dismiss link, which shares `ACTION_LINK`.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { BedInventoryEditor } from '../../components/admin/lodging/BedInventoryEditor'
import { JotformQueue } from '../../components/admin/lodging/JotformQueue'
import { LodgingAliasesPanel } from '../../components/admin/lodging/LodgingAliasesPanel'
import { LodgingAreasDrawer } from '../../components/admin/lodging/LodgingAreasDrawer'
import { LodgingUnitRow } from '../../components/admin/lodging/LodgingUnitRow'
import { amenitiesOf } from '../../components/admin/lodging/unitAmenities'
import { UnitAmenityFieldset } from '../../components/admin/lodging/UnitAmenityFieldset'
import { WeekendStatusPanel } from '../../components/admin/lodging/WeekendStatusPanel'
import { GridEditorRow } from '../../components/camperships/requests/GridEditorRow'
import { ROW_OLIVIA } from '../../components/camperships/requests/gridFixtures'
import type { WalkEditorProps } from '../../components/camperships/editor/useEditorWalk'
import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import type { LodgingUnitRecord } from '../../types/lodging'
import { expectFixture } from './fixture'
import { snip } from './snip'
import { CAPTURE_WAIT } from './wait'

const listLodgingAliases = vi.fn()
const listLodgingUnits = vi.fn()
const listLodgingAreas = vi.fn()
vi.mock('../../services/lodgingCrud', () => ({
  listLodgingAliases: (...a: unknown[]) => listLodgingAliases(...a),
  listLodgingUnits: (...a: unknown[]) => listLodgingUnits(...a),
  listLodgingAreas: (...a: unknown[]) => listLodgingAreas(...a),
  createLodgingAlias: vi.fn(),
  updateLodgingAlias: vi.fn(),
  deleteLodgingAlias: vi.fn(),
  createLodgingArea: vi.fn(),
  updateLodgingArea: vi.fn(),
  deleteLodgingArea: vi.fn(),
  reorderLodgingAreas: vi.fn(),
  setWeekendSessionStatus: vi.fn(),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../hooks/useCurrentYear', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useCurrentYear')>()),
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn(), isYearReady: true }),
}))
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSessions: () => ({
    isLoading: false,
    error: null,
    data: {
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
    },
  }),
}))
const queue = { data: undefined as unknown, isLoading: false, error: null as Error | null }
vi.mock('../../hooks/useJotformAdmin', () => ({
  useJotformWeekendQueue: () => queue,
  useJotformSubmissionAction: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('../../hooks/camperships/useAidEditorPreview', () => ({
  useAidEditorPreview: () => ({ preview: { status: 'idle' }, onAmountChange: () => undefined }),
}))

Element.prototype.scrollIntoView = vi.fn()

const YEAR: CurrentYearContextType = {
  currentYear: 2026,
  setCurrentYear: vi.fn(),
  availableYears: [2026],
  isTransitioning: false,
  isYearReady: true,
}
const wrap = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CurrentYearContext.Provider value={YEAR}>
      <MemoryRouter>{ui}</MemoryRouter>
    </CurrentYearContext.Provider>
  </QueryClientProvider>
)
const q = (sel: string) => Array.from(document.body.querySelectorAll(sel))
const byText = (text: string | RegExp, sel = 'button') =>
  q(sel).filter((el) =>
    typeof text === 'string' ? el.textContent.trim() === text : text.test(el.textContent)
  )

const unit = (over: Partial<LodgingUnitRecord>): LodgingUnitRecord => ({
  id: 'u1',
  area: 'area_1',
  name: 'Cabin A',
  code: 'cabin-a',
  parent_unit: '',
  map_x: 0,
  map_y: 0,
  sleeps: 0,
  beds: null,
  bathroom: 'none',
  bathroom_group: '',
  near_bathhouse: false,
  has_power: false,
  has_ac: false,
  has_fridge: false,
  is_accessible: false,
  has_tub: false,
  has_crib: false,
  has_changing_table: false,
  has_shared_fridge: false,
  is_weatherized: false,
  has_plumbing: false,
  has_space_heater: false,
  has_lights: false,
  has_heat: false,
  has_pack_play_space: false,
  has_kitchen: false,
  has_living_room: false,
  inventory_class: 'family_pool',
  shareability: '',
  is_confirmed: false,
  is_active: true,
  is_container: false,
  default_combined: false,
  notes: '',
  ...over,
})

describe('button capture 12a: lodging admin action links and outline buttons', () => {
  it('admin/lodging/LodgingAliasesPanel.tsx:245,:253 edit and delete', async () => {
    listLodgingUnits.mockResolvedValue([])
    listLodgingAliases.mockResolvedValue([
      {
        id: 'a2',
        alias_string: 'CabinA (legacy label)',
        member_units: ['u3'],
        valid_from_year: 0,
        valid_to_year: 0,
        source_field: '',
        notes: '',
        expand: { member_units: [{ id: 'u3', name: 'Cabin A', code: 'cabin-a' }] },
      },
    ])
    render(wrap(<LodgingAliasesPanel />))
    await screen.findByText('CabinA (legacy label)', undefined, CAPTURE_WAIT)
    expectFixture(
      'button',
      'lodging-aliases-panel-245',
      snip([...byText('Edit'), ...byText('Delete')])
    )
  })

  it('admin/lodging/LodgingAreasDrawer.tsx:188 delete', async () => {
    listLodgingAreas.mockResolvedValue([
      { id: 'a1', name: 'North Zone', code: 'NORTH', map_x: 0.2, map_y: 0.3, sort_order: 1 },
    ])
    render(wrap(<LodgingAreasDrawer open onClose={vi.fn()} />))
    await screen.findByRole('button', { name: 'Delete North Zone' }, CAPTURE_WAIT)
    expectFixture('button', 'lodging-areas-drawer-188', snip(byText('Delete')))
  })

  it('admin/lodging/LodgingUnitRow.tsx:140,:149,:158 confirm, edit, deactivate', () => {
    render(
      <table>
        <tbody>
          <LodgingUnitRow
            unit={unit({ is_confirmed: false })}
            depth={0}
            isSelected={false}
            onToggleSelect={vi.fn()}
            onEdit={vi.fn()}
            onConfirm={vi.fn()}
            onDeactivate={vi.fn()}
          />
        </tbody>
      </table>
    )
    expectFixture(
      'button',
      'lodging-unit-row-140',
      snip([...byText('Confirm'), ...byText('Edit'), ...byText('Deactivate')])
    )
  })

  it('admin/lodging/UnitAmenityFieldset.tsx:233,:251 add room and clear it', () => {
    const room = unit({ id: 'u2', name: 'Cabin B', code: 'cabin-b' })
    render(
      <UnitAmenityFieldset
        value={{ ...amenitiesOf(unit({})), bathroom: 'shared', bathroom_group: 'bg-1' }}
        onChange={vi.fn()}
        bathroomGroups={['bg-1']}
        shareParent={unit({ id: 'p1', name: 'North Lodge', code: 'north-lodge' })}
        sharePeers={[]}
        shareCandidates={[room]}
        onAddSharePeer={vi.fn()}
        onRemoveSharePeer={vi.fn()}
        shareability=""
        onShareabilityChange={vi.fn()}
        inventoryClass="family_pool"
        isContainer={false}
      />
    )
    expectFixture(
      'button',
      'unit-amenity-fieldset-233',
      snip([...byText('Add room'), ...byText('Clear it')])
    )
  })

  it('admin/lodging/BedInventoryEditor.tsx:119 add bed', () => {
    render(<BedInventoryEditor beds={[]} onChange={vi.fn()} />)
    expectFixture('button', 'bed-inventory-editor-119', snip(byText('Add bed')))
  })

  it('admin/lodging/WeekendStatusPanel.tsx:179 cancel and reinstate', () => {
    render(wrap(<WeekendStatusPanel />))
    expectFixture(
      'button',
      'weekend-status-panel-179',
      snip([...byText('Cancel'), ...byText('Reinstate')])
    )
  })

  it('admin/lodging/JotformQueue.tsx:228,:260,:460,:510 link, link write-in, unlink, link row', () => {
    const WW = 1000002
    const filing = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
      submission_id: id,
      session_cm_id: WW,
      submitted_name: name,
      submitted_at: '2026-08-31 09:00:00',
      match_status: 'unmatched',
      suggestions: [],
      ...extra,
    })
    queue.data = {
      year: 2026,
      session_cm_id: WW,
      scenario: '',
      unmatched: [
        filing('6600000000000000002', 'Emma Ohnson', {
          suggestions: [
            {
              kind: 'did_you_mean',
              label: 'Did you mean Emma Johnson?',
              person_cm_id: 1000005,
              guest_name: 'Emma Johnson',
            },
          ],
        }),
        filing('6600000000000000032', 'Olivia Chen', {
          write_in_suggestion: 'u_cedar/Olivia Chen',
        }),
      ],
      resolved: [
        {
          submission_id: '6600000000000000003',
          session_cm_id: WW,
          submitted_name: 'Liam Riley',
          submitted_at: '2026-09-01 09:00:00',
          match_status: 'staff',
          person_cm_id: 1000006,
          guest_name: 'Liam Garcia',
        },
      ],
      write_ins: [],
      write_in_options: [
        {
          option_id: 'u_cedar/Olivia Chen',
          session_cm_id: WW,
          unit_id: 'u_cedar',
          unit_name: 'Cedar 3',
          occupant_name: 'Olivia Chen',
        },
      ],
      write_in_link_suggestions: [
        {
          option_id: 'u_cedar/Olivia Chen',
          unit_id: 'u_cedar',
          unit_name: 'Cedar 3',
          occupant_name: 'Olivia Chen',
          submission_id: '6600000000000000032',
          filer_name: 'Olivia Chen',
          linked_in: '',
          label: "Link to Olivia Chen's filing",
          similar: false,
        },
        {
          option_id: 'u_cedar/Riley',
          unit_id: 'u_cedar',
          unit_name: 'Cedar 3',
          occupant_name: 'Riley',
          submission_id: '6600000000000000033',
          filer_name: 'Riley Sam',
          linked_in: 'the live board',
          label: "Link to Riley Sam's filing (linked in the live board)",
          similar: false,
        },
      ],
      guests: [
        {
          person_cm_id: 1000005,
          display_name: 'Emma Johnson',
          session_cm_id: WW,
          has_submission: false,
        },
      ],
    }
    render(<JotformQueue year={2026} sessionCmId={WW} scenario="" />)
    const links = q('button').filter((b) =>
      /^(Link to |Link write-in |Unlink |Link .* to )/.test(b.getAttribute('aria-label') ?? '')
    )
    expectFixture('button', 'jotform-queue-228', snip(links))
  })

  it('camperships/requests/GridEditorRow.tsx:83 dismiss', () => {
    const walk: WalkEditorProps = {
      draft: undefined,
      saving: false,
      saveError: 'Round 1 is not posted yet.',
      showProblem: false,
      onDraftChange: () => undefined,
      onSave: () => undefined,
      onMove: () => undefined,
      onCancel: () => undefined,
      onGone: () => undefined,
    }
    render(
      <MemoryRouter>
        <GridEditorRow
          row={{ ...ROW_OLIVIA, appeal_refusal: 'Round 1 is not posted yet.' }}
          walk={walk}
        />
      </MemoryRouter>
    )
    expectFixture('button', 'grid-editor-row-83', snip(byText('Dismiss')))
  })
})
