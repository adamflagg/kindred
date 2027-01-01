// Commit A for plan 08 (overlays), main group: dialog frames, popovers and the role/user drawers, pinned on
// the unmigrated call sites. Mocks are copied from each call site's own test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'

import BunkSwapModal from '../../components/BunkSwapModal'
import BunkRequestsUpload from '../../components/BunkRequestsUpload'
import { ConfirmActionPopover } from '../../components/ConfirmActionPopover'
import { HistoryFilters } from '../../components/camperships/season/HistoryFilters'
import type { HistoryFilters as Filters } from '../../components/camperships/season/historyModel'
import { ScenarioPopover } from '../../components/camperships/season/scenarios/ScenarioPopover'
import GraphControls from '../../components/graph/GraphControls'
import GraphDisplayMenu from '../../components/graph/GraphDisplayMenu'
import GraphFilterPopover from '../../components/graph/filter/GraphFilterPopover'
import { SubjectNoteCorner } from '../../components/notes/SubjectNoteCorner'
import { SubjectNotesScope } from '../../components/notes/SubjectNotesScope'
import { NewTraceModal } from '../../components/pipeline-debug/NewTraceModal'
import { RequestContext } from '../../components/pipeline-debug/sidebar/RequestContext'
import type { TraceData } from '../../components/pipeline-debug/types'
import ClearAssignmentsDialog from '../../components/session/ClearAssignmentsDialog'
import { MapUnitPopover } from '../../components/weekend/MapUnitPopover'
import type { MapUnit } from '../../components/weekend/mapModel'
import { makeProps } from '../../components/admin/users/testFixtures'
import type { LodgingUnitRow, RosterPartyRow, WriteInCoverRow } from '../../types/lodging'
import type { BunkWithCampers } from '../../types/app-types'
import { HOUSEHOLD } from '../../test/notesScope'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { canonical } from './overlaysCanonical'
import { CAPTURE_WAIT } from './wait'

// BunkRequestsUpload
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: vi.fn(),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../services/sync', () => ({ syncService: { uploadBunkRequestsCSV: vi.fn() } }))
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
// NewTraceModal
vi.mock('../../hooks/useSearchPersons', () => ({
  useSearchPersons: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useOriginalRequestsByCamper', () => ({
  useOriginalRequestsByCamper: () => ({ data: undefined, isLoading: false }),
}))
// SubjectNotePopover
vi.mock('../../hooks/useSubjectNotes', () => ({
  useSubjectNotes: () => ({ data: { notes: [] } }),
  useSaveSubjectNote: () => ({ mutateAsync: vi.fn() }),
  usePromoteSubjectNote: () => ({ mutateAsync: vi.fn() }),
}))
// RoleDrawer + UserDrawer
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: vi.fn(),
    hasAnyPermission: vi.fn(),
    isAdmin: true,
    permissions: [],
  }),
}))
vi.mock('../../hooks/usePermissionDescriptions', () => ({
  usePermissionDescriptions: () => ({ data: undefined }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    files: { getURL: vi.fn() },
    collection: () => ({ create: vi.fn(), update: vi.fn(), delete: vi.fn() }),
    createBatch: () => ({
      collection: () => ({ create: vi.fn(), delete: vi.fn() }),
      send: () => Promise.resolve([]),
    }),
  },
}))
const { RoleDrawer } = await import('../../components/admin/users/RoleDrawer')
const { UserDrawer } = await import('../../components/admin/users/UserDrawer')

const minimalTraceData: TraceData = {
  pre_phase1: {
    original_text: 'I want to bunk with Emma Johnson',
    cleaned_text: 'I want to bunk with Emma Johnson',
    field_path: 'bunk_with',
    action: 'parsed',
    na_prefix_stripped: false,
    skip_reason: null,
    socialize_mapped_value: null,
    requester_info: { name: 'Liam Garcia', cm_id: 12345, grade: '5' },
    session_cm_ids: [1000001],
    staff_metadata: null,
  },
  phase1_parse: {
    ran: true,
    is_valid: true,
    parsed_intents: [
      {
        target_name: 'Emma Johnson',
        request_type: 'BUNK_WITH',
        confidence: 0.9,
        keywords_found: [],
        needs_clarification: false,
        reasoning: '',
        ai_reasoning_summary: null,
        parse_notes: '',
        temporal_info: null,
        csv_position: 0,
      },
    ],
    ai_raw_response: {},
    parse_request: {},
    error_message: null,
    ai_reasoning_summary: null,
    token_count: null,
    processing_time_ms: null,
    sanitization: {
      is_suspicious: false,
      risk_level: null,
      confidence_penalty: 0,
    },
  },
  validation: {
    type_validation: { passed: true, rejected: [] },
    temporal_conflicts: { filtered: 0, details: [] },
    source_text_validation: { rejected: 0, hallucinated_names: [], unit_names: [] },
  },
  phase2_resolution: [
    {
      target_name: 'Emma Johnson',
      fast_path_tried: [],
      fast_path_result: null,
      pipeline_strategies_tried: [],
      final_result: {
        person_name: 'Emma Johnson',
        person_cm_id: 54321,
        confidence: 0.95,
        method: 'exact_match',
        is_resolved: true,
        is_ambiguous: false,
        confidence_factors: {},
      },
      all_candidates: [],
      social_graph_details: {
        enhanced: false,
        connection_strength: null,
        shared_friends: null,
        smart_resolved: false,
        candidates_reranked: false,
      },
      staff_filtered: false,
      hallucination_detected: false,
      spread_filter_applied: false,
    },
  ],
  historical_verification: {
    ran: false,
    boost_applied: false,
    original_confidence: null,
    boosted_confidence: null,
  },
  phase3_disambiguation: [],
  batch_signals: {
    reciprocal: {
      detected: false,
      pair_cm_id: null,
      boost_applied: false,
      boost_amount: null,
    },
  },
  conflict_detection: { has_conflict: false, details: [] },
  disposition: {
    final_bunk_requests: [
      {
        bunk_request_id: null,
        requester_cm_id: 12345,
        requested_cm_id: 54321,
        requested_name: 'Emma Johnson',
        request_type: 'BUNK_WITH',
        status: 'RESOLVED',
        confidence: 0.95,
        resolution_method: 'exact_match',
        declined_reason: '',
        disposition_reason: '',
        is_reciprocal: false,
      },
    ],
  },
  dedup_save: {
    was_duplicate: false,
    kept_over: null,
    self_reference: { detected: false },
  },
}

function makeBunk(overrides: Partial<BunkWithCampers>): BunkWithCampers {
  return {
    id: 'bunk-x',
    cm_id: 1001,
    name: 'G-9',
    gender: 'F',
    is_active: true,
    sort_order: 0,
    year: 2026,
    created: '2026-01-01T00:00:00Z',
    updated: '2026-01-01T00:00:00Z',
    collectionId: 'bunks',
    collectionName: 'bunks',
    campers: [],
    occupancy: 0,
    utilization: 0,
    ...overrides,
  } as BunkWithCampers
}

function cover(): WriteInCoverRow {
  return {
    unit_id: 'u1',
    unit_code: 'cedar-1',
    unit_name: 'Cedar 1',
    occupant_name: 'Emma Johnson',
    note: '',
  }
}

function unitRow(overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
  return {
    unit_id: 'u1',
    code: 'cedar-1',
    name: 'Cedar 1',
    area_code: 'CG',
    area_name: 'Cedar Grove',
    sleeps: 4,
    bathroom: 'shared',
    bathroom_group: '',
    near_bathhouse: false,
    has_power: false,
    has_ac: false,
    has_fridge: false,
    is_accessible: false,
    power_coverage: 'none',
    ac_coverage: 'none',
    fridge_coverage: 'none',
    has_ramp: '',
    ramp_coverage: 'none',
    is_confirmed: false,
    is_active: true,
    is_container: false,
    inventory_class: 'family_pool',
    shareability: 'single_party',
    family_available_override: null,
    reason: '',
    is_family_available: true,
    map_x: 0.4,
    map_y: 0.5,
    ...overrides,
  }
}

function party(name: string): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: 9001,
    person_cm_id: 0,
    display_name: name,
    adults: [],
    children: [],
    party_size: 3,
    unit_code: 'cedar-1',
    unit_name: 'Cedar 1',
    is_merged_slot: false,
    arrival_eta: '',
    is_returning: false,
    share: { preference: 'unknown', preference_raw: '', proximity: [], request_text: '' },
    flags: {
      needs_private_bathroom: false,
      needs_power: false,
      needs_accommodation: false,
      accommodation_is_mandatory: false,
      has_infant: false,
    },
  }
}

const NONE: Filters = {
  kind: null,
  actor: null,
  since: null,
  until: null,
  q: '',
  intake: false,
  page: 1,
}

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

// The user drawer says how long ago a person was active, so today is fixed.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('plan 08 capture: dialogs', () => {
  it('dialog/bunk-swap-modal', () => {
    const source = makeBunk({ id: 'g9', name: 'Cabin 7' })
    const { container } = render(
      <BunkSwapModal
        source={source}
        allBunks={[
          source,
          makeBunk({ id: 'g3', name: 'Cabin 8', campers: Array(10).fill({}) as never }),
          makeBunk({ id: 'g5', name: 'Cabin 9', campers: Array(11).fill({}) as never }),
        ]}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />
    )
    expectFixture(
      'dialog',
      'bunk-swap-modal',
      normalisedHtml(canonical(container.firstElementChild!))
    )
  })

  it('dialog/clear-assignments', () => {
    const { container } = render(
      <ClearAssignmentsDialog isOpen onClose={vi.fn()} onConfirm={vi.fn()} />
    )
    expectFixture(
      'dialog',
      'clear-assignments',
      normalisedHtml(canonical(container.firstElementChild!))
    )
  })

  it('dialog/bunk-requests-upload', async () => {
    const { container } = render(
      <QueryClientProvider client={client()}>
        <BunkRequestsUpload />
      </QueryClientProvider>
    )
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['name,target\nEmma Johnson,Liam Garcia'], 'requests.csv', {
      type: 'text/csv',
    })
    fireEvent.change(fileInput, { target: { files: [file] } })
    await screen.findByText(/requests\.csv/, undefined, CAPTURE_WAIT)
    expectFixture(
      'dialog',
      'bunk-requests-upload',
      normalisedHtml(canonical(container.querySelector('.fixed.inset-0')!))
    )
  })

  it('dialog/new-trace-modal', () => {
    const { container } = render(
      <QueryClientProvider client={client()}>
        <NewTraceModal
          isOpen
          onClose={vi.fn()}
          onRunTrace={vi.fn()}
          isRunning={false}
          year={2025}
        />
      </QueryClientProvider>
    )
    expectFixture(
      'dialog',
      'new-trace-modal',
      normalisedHtml(canonical(container.firstElementChild!))
    )
  })

  it('dialog/reprocess-confirm', async () => {
    const { container } = render(
      <RequestContext traceData={minimalTraceData} activeIntentIndex={0} onReprocess={vi.fn()} />
    )
    await userEvent.click(screen.getByRole('button', { name: /reprocess/i }))
    expectFixture(
      'dialog',
      'reprocess-confirm',
      normalisedHtml(canonical(container.querySelector('.fixed.inset-0')!))
    )
  })
})

describe('plan 08 capture: popovers', () => {
  for (const action of ['approve', 'decline'] as const) {
    it(`popover/confirm-${action}`, () => {
      render(
        <ConfirmActionPopover
          isOpen
          anchorRect={{ top: 200, left: 300, width: 40, height: 40 }}
          action={action}
          onConfirm={vi.fn()}
          onCancel={vi.fn()}
        />
      )
      expectFixture(
        'popover',
        `confirm-${action}`,
        normalisedHtml(canonical(document.querySelector('[role="dialog"]')!))
      )
    })
  }

  it('popover/subject-note', () => {
    render(
      <SubjectNotesScope year={2026} sessionCmId={1000005} scenarioId="" scenarioName="" canManage>
        <div data-family-card className="group relative">
          <SubjectNoteCorner subject={HOUSEHOLD} label="Johnson" containing="padding" />
        </div>
      </SubjectNotesScope>
    )
    fireEvent.click(screen.getByRole('button', { name: /note/i }), { detail: 1 })
    expectFixture(
      'popover',
      'subject-note',
      normalisedHtml(canonical(document.querySelector('[data-note-popover]')!))
    )
  })

  it('popover/map-unit', () => {
    // A cluster (two or more units) is what renders the bordered menu rows: one unit holds a write-in,
    // the other a rostered family, so both row looks are in the fixture.
    const mark = (unit: LodgingUnitRow, parties: RosterPartyRow[], x: number): MapUnit => ({
      unit,
      parties,
      consent: null,
      hue: 'hsl(160 45% 42%)',
      buildingCode: 'cedar',
      roomCount: 1,
      capacity: unit.sleeps ?? null,
      spanWidth: 0,
      x,
      y: 0.5,
    })
    const writeInUnit = unitRow({ write_ins: [cover()], occupant_name: 'Emma Johnson' })
    const familyUnit = unitRow({ unit_id: 'u2', code: 'cedar-2', name: 'Cedar 2' })
    render(
      <MapUnitPopover
        units={[mark(writeInUnit, [], 0.4), mark(familyUnit, [party('Johnson')], 0.5)]}
        hue="hsl(160 45% 42%)"
        onOpenParty={vi.fn()}
      />
    )
    expect(screen.getByTestId('map-popover-writein')).toBeInTheDocument()
    expect(screen.getByTestId('map-popover-family')).toBeInTheDocument()
    expectFixture(
      'popover',
      'map-unit',
      normalisedHtml(canonical(document.querySelector('[data-map-popover]')!))
    )
  })

  it('popover/history-dates', async () => {
    render(
      <HistoryFilters
        filters={NONE}
        actors={['finance@example.com', 'system:intake']}
        kindCounts={[{ kind: 'rules' as const, operations: 15 }]}
        total={112}
        canSeeRules
        counting={false}
        onChange={vi.fn()}
        onClear={vi.fn()}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /dates|when|any time/i }))
    expectFixture(
      'popover',
      'history-dates',
      normalisedHtml(canonical(screen.getByTestId('history-dates-popover')))
    )
  })

  it('popover/graph-display-menu', async () => {
    render(
      <GraphDisplayMenu
        showBubbles
        onToggleBubbles={vi.fn()}
        showUnits
        onToggleUnits={vi.fn()}
        crossScope={false}
        onToggleCrossScope={vi.fn()}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /display/i }))
    expectFixture(
      'popover',
      'graph-display-menu',
      normalisedHtml(canonical(document.querySelector('[role="menu"]')!))
    )
  })

  it('popover/graph-export-menu', async () => {
    render(
      <GraphControls
        showHelp={false}
        onToggleHelp={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        onZoomIn={vi.fn()}
        onZoomOut={vi.fn()}
        onFit={vi.fn()}
        onDownload={vi.fn()}
      />
    )
    await userEvent.click(screen.getByTitle('Download as PNG'))
    expectFixture(
      'popover',
      'graph-export-menu',
      normalisedHtml(canonical(document.querySelector('[role="menu"]')!))
    )
  })

  it('popover/graph-filter', () => {
    render(
      <GraphFilterPopover
        open
        onClose={vi.fn()}
        selectedUnits={[]}
        selectedBunks={[]}
        allBunks={[
          { cmId: 1, name: 'B-3' },
          { cmId: 2, name: 'G-3' },
        ]}
        onAddUnit={vi.fn()}
        onRemoveUnit={vi.fn()}
        onAddBunk={vi.fn()}
        onRemoveBunk={vi.fn()}
        onClear={vi.fn()}
      />
    )
    expectFixture(
      'popover',
      'graph-filter',
      normalisedHtml(canonical(document.querySelector('[role="dialog"]')!))
    )
  })

  for (const [name, editor, align] of [
    ['scenario-left', false, 'left'],
    ['scenario-editor-right', true, 'right'],
  ] as const) {
    it(`popover/${name}`, () => {
      function Harness() {
        const anchor = useRef<HTMLButtonElement>(null)
        return (
          <div>
            <button ref={anchor} type="button">
              Anchor
            </button>
            <ScenarioPopover
              open
              onClose={vi.fn()}
              anchor={anchor}
              align={align}
              width={320}
              testId="scenario-pop"
              editor={editor}
            >
              <p>Emma Johnson</p>
            </ScenarioPopover>
          </div>
        )
      }
      render(<Harness />)
      expectFixture('popover', name, normalisedHtml(canonical(screen.getByTestId('scenario-pop'))))
    })
  }
})

describe('plan 08 capture: drawers', () => {
  function drawerTree(node: React.ReactNode) {
    return (
      <QueryClientProvider client={client()}>
        <MemoryRouter>{node}</MemoryRouter>
      </QueryClientProvider>
    )
  }

  it('drawer/role-drawer', () => {
    const props = makeProps()
    render(
      drawerTree(
        <RoleDrawer
          roleId="r-exec"
          data={props.data}
          registry={props.registry}
          url={props.url}
          onClose={vi.fn()}
          onCreated={vi.fn()}
        />
      )
    )
    const drawer = screen.getByTestId('role-drawer')
    expectFixture(
      'drawer',
      'role-drawer',
      normalisedHtml(canonical(drawer.closest('[class*="z-[60]"]')!.parentElement!))
    )
  })

  it('drawer/user-drawer', () => {
    const props = makeProps()
    const user = props.data.users.find((u) => u.id === 'u-emma')!
    render(
      drawerTree(
        <UserDrawer user={user} data={props.data} registry={props.registry} onClose={vi.fn()} />
      )
    )
    const drawer = screen.getByTestId('user-drawer')
    expectFixture(
      'drawer',
      'user-drawer',
      normalisedHtml(canonical(drawer.closest('[class*="z-[60]"]')!.parentElement!))
    )
  })
})

describe('plan 08 capture: toaster', () => {
  it('toast/app-toaster (source proof)', () => {
    const sources = import.meta.glob<string>(['../../App.tsx', '../Toaster.tsx'], {
      query: '?raw',
      import: 'default',
      eager: true,
    })
    const holders = Object.values(sources).filter((s) => s.includes('position="top-center"'))
    expect(holders).toHaveLength(1)
    const src = holders[0]!
    const start = src.indexOf('<Toaster')
    const end = src.indexOf('</Toaster>') + '</Toaster>'.length
    expectFixture('toast', 'app-toaster', src.slice(start, end).replace(/\s+/g, ' ').trim())
  })
})
