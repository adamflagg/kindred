/**
 * Regression test for #1881: SyncTab's generic sync card computed its Run button's `disabled`
 * state from a hand-maintained list — `isRunning || isPending || runIndividualSync.isPending ||
 * runOnDemandSync.isPending` — that never referenced any of the ten type-specific mutation
 * hooks (family_camp_derived, lodging_assignments, staff_skills,
 * financial_aid_applications, aid_postings, camper_dietary,
 * camper_transportation, quest_registrations, staff_applications, staff_vehicle_info). A
 * double-click on one of those cards could submit a second request before status polling
 * flipped the card to "running".
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import toast from '../../kit/toast'
import { KIT_BTN, KIT_BTN2, KIT_BTN_SOFT, KIT_POPEN_META } from '../../kit/tokens'
import { aidOptions, aidPicked, chooseAid } from '../../test/aidPicker'
import { SyncTab } from './SyncTab'
import { hasManualTrigger, YEAR_SYNC_TYPES } from './syncTypes'

// Mutable so tests can simulate CurrentYearContext going from 0 (not yet loaded) to the real
// configured year across a rerender -- see the "live year after a hard refresh" describe block
// below. Reset to the file's long-standing default in that block's own afterEach so it doesn't
// leak into every other test here, which all assume 2027.
let currentYearMock = 2027
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => currentYearMock,
}))

const idleStatus = { status: 'idle' } as const

// Mutable per-test override for the stranded_assignment_cleanup status, read at call time so a
// single test (#2161's lodging⚠ badge) can inject a status without re-declaring the whole mock.
// Reset in `beforeEach` so tests stay isolated.
let strandedAssignmentCleanupStatus: unknown = idleStatus

// #2295 needs two more injectable statuses, one per card path: `persons` is a
// year sync (renderSyncCard) and `staff_lookups` is a global one (the second,
// inlined card block further down SyncTab). Both are reset in afterEach.
let personsStatus: unknown = idleStatus
let staffLookupsStatus: unknown = idleStatus

// #2267 needs its own injectable status: `staff` is a year sync (renderSyncCard) and is not
// covered by any existing entry above. Reset in afterEach.
let staffStatus: unknown = idleStatus

// kindred#2356: `camper_transportation` is a year sync (renderSyncCard) and needs its own
// injectable status to pin the skipped_values badge. Reset in afterEach.
let camperTransportationStatus: unknown = idleStatus

// kindred#2891: `aid_postings` (the Aid Ledger card) needs its own injectable status to pin the
// aid⚠ badge. Reset in afterEach.
let aidPostingsStatus: unknown = idleStatus

// Season fields published next to `_configured_year` (`_synced_years`, `_season_source`);
// absent by default, like an older backend. Reset in the season-line describe's afterEach.
let seasonStatusFields: Record<string, unknown> = {}

// The season SyncTab asks the status for, one entry per render (useSyncCompletionToasts'
// argument). Reset in the per-season status describe's afterEach.
let toastsViewedYears: Array<number | undefined> = []

vi.mock('../../hooks/useSyncCompletionToasts', () => ({
  useSyncCompletionToasts: (viewedYear?: number) => {
    toastsViewedYears.push(viewedYear)
    return {
      ...seasonStatusFields,
      family_camp_derived: idleStatus,
      lodging_assignments: idleStatus,
      staff_skills: idleStatus,
      financial_aid_applications: idleStatus,
      get aid_postings() {
        return aidPostingsStatus
      },
      camper_dietary: idleStatus,
      quest_registrations: idleStatus,
      staff_applications: idleStatus,
      staff_vehicle_info: idleStatus,
      get stranded_assignment_cleanup() {
        return strandedAssignmentCleanupStatus
      },
      get persons() {
        return personsStatus
      },
      get staff_lookups() {
        return staffLookupsStatus
      },
      get staff() {
        return staffStatus
      },
      get camper_transportation() {
        return camperTransportationStatus
      },
    }
  },
}))

// The Sessions card's lineage-audit lines have their own tests; here a marker shows where they mount.
vi.mock('./SessionLineageAuditLine', () => ({
  SessionLineageAuditLine: () => <div>lineage audit lines</div>,
}))
// So has the Assignments card's line on summers with no cabins.
vi.mock('./MissingCabinsLine', () => ({
  MissingCabinsLine: () => <div>missing cabins lines</div>,
}))

const notPending = { mutate: vi.fn(), isPending: false }

vi.mock('../../hooks/useRunIndividualSync', () => ({ useRunIndividualSync: () => notPending }))
vi.mock('../../hooks/useRunOnDemandSync', () => ({ useRunOnDemandSync: () => notPending }))
// kindred#2593's year-change reset needs its own spy: `syncService` is React state, and a
// controlled <select> whose value matches no <option> reports the FIRST option ("all") in the
// DOM either way -- so reading select.value cannot tell a reset apart from a stale selection.
// What the stale selection actually costs is the request, so assert the request.
const unifiedSyncMutate = vi.hoisted(() => vi.fn())
vi.mock('../../hooks/useUnifiedSync', () => ({
  useUnifiedSync: () => ({ mutate: unifiedSyncMutate, isPending: false }),
}))
vi.mock('../../hooks/useProcessRequests', () => ({ useProcessRequests: () => notPending }))
vi.mock('../../hooks/useFamilyCampDerivedSync', () => ({
  useFamilyCampDerivedSync: () => notPending,
}))
vi.mock('../../hooks/useLodgingAssignmentsSync', () => ({
  useLodgingAssignmentsSync: () => notPending,
}))
vi.mock('../../hooks/useStaffSkillsSync', () => ({ useStaffSkillsSync: () => notPending }))
vi.mock('../../hooks/useFinancialAidApplicationsSync', () => ({
  useFinancialAidApplicationsSync: () => notPending,
}))
vi.mock('../../hooks/useAidPostingsSync', () => ({
  useAidPostingsSync: () => notPending,
}))
// The mutation under test: camper_dietary was one of the ten hooks missing from the disabled
// condition entirely. Marking it pending must disable ONLY the Dietary card.
vi.mock('../../hooks/useCamperDietarySync', () => ({
  useCamperDietarySync: () => ({ mutate: vi.fn(), isPending: true }),
}))
vi.mock('../../hooks/useCamperTransportationSync', () => ({
  useCamperTransportationSync: () => notPending,
}))
vi.mock('../../hooks/useQuestRegistrationsSync', () => ({
  useQuestRegistrationsSync: () => notPending,
}))
vi.mock('../../hooks/useStaffApplicationsSync', () => ({
  useStaffApplicationsSync: () => notPending,
}))
vi.mock('../../hooks/useStaffVehicleInfoSync', () => ({
  useStaffVehicleInfoSync: () => notPending,
}))
vi.mock('../../hooks/useCancelQueuedSync', () => ({ useCancelQueuedSync: () => notPending }))
vi.mock('../../hooks/useCancelRunningSync', () => ({ useCancelRunningSync: () => notPending }))
vi.mock('../../hooks/useRunPhaseSync', () => ({ useRunPhaseSync: () => notPending }))

// #2600: the phase header's "(N jobs)" count and the Run Phase button's own count are
// deliberately different facts (membership vs. what a phase run actually starts), so the
// button's count comes from this separate query hook rather than `types.length`. Most tests
// don't care about it, so the default mock reports no data -- the button falls back to plain
// "Run Phase" text, same as the pre-#2600 behavior -- and the one test that does care
// (below) overrides it per-call.
let syncPhasesData: unknown = undefined
vi.mock('../../hooks/useSyncPhasesAPI', () => ({
  useSyncPhasesAPI: () => ({ data: syncPhasesData }),
}))

function renderSyncTab() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <SyncTab />
    </QueryClientProvider>
  )
  return {
    ...utils,
    // Re-renders the SAME mounted tree against the SAME queryClient, so a test can change
    // `currentYearMock` (simulating CurrentYearContext resolving the backend's configured year
    // after mount) and observe how SyncTab's own state responds -- rather than mounting a fresh
    // instance, which would start from the new year and never exercise the stale-state bug.
    rerenderSyncTab: () =>
      utils.rerender(
        <QueryClientProvider client={queryClient}>
          <SyncTab />
        </QueryClientProvider>
      ),
  }
}

function getCard(cardName: string) {
  // The service picker lists the same names while it is open, so scope to the card's title <div>.
  const heading = screen.getByText(cardName, { selector: 'div' })
  const card = heading.closest('.flex.flex-col')
  if (!card) throw new Error(`could not find card for ${cardName}`)
  return card as HTMLElement
}

function getCardRunButton(cardName: string) {
  return within(getCard(cardName)).getByRole('button', { name: /run/i })
}

// The header's two pickers.
const pickSeason = (year: string) => chooseAid('Season', year)
const pickService = (name: string) => chooseAid('Service', name)
const nameOfJob = (id: string) => YEAR_SYNC_TYPES.find((t) => t.id === id)?.name ?? id

describe('SyncTab generic card pending guard (#1881)', () => {
  it('disables a card whose own type-specific mutation is pending', () => {
    renderSyncTab()

    expect(getCardRunButton('Dietary')).toBeDisabled()
  })

  it('leaves an unrelated type-specific card enabled', () => {
    renderSyncTab()

    expect(getCardRunButton('Lodging Assignments')).not.toBeDisabled()
    expect(getCardRunButton('Staff Skills')).not.toBeDisabled()
  })
})

// Regression test for #2161: Stats.LodgingProdAuditWarnings (pocketbase/sync/orchestrator.go)
// had zero frontend consumers. The bunk-side prod_audit_warnings already renders an amber
// "prod⚠" badge on the Stranded Assignment Cleanup card; the parallel lodging count must render
// its own distinguishable "lodging⚠" badge on the same card.
describe('SyncTab lodging prod audit warnings badge (#2161)', () => {
  afterEach(() => {
    strandedAssignmentCleanupStatus = idleStatus
  })

  it('renders a lodging⚠ badge when lodging_prod_audit_warnings is positive', () => {
    strandedAssignmentCleanupStatus = {
      status: 'success',
      summary: {
        created: 0,
        updated: 0,
        skipped: 0,
        errors: 0,
        lodging_prod_audit_warnings: 3,
      },
    }

    renderSyncTab()

    const heading = screen.getByText('Stranded Assignment Cleanup', { selector: 'div' })
    const card = heading.closest('.flex.flex-col')
    if (!card) throw new Error('could not find Stranded Assignment Cleanup card')

    expect(within(card as HTMLElement).getByText('3 lodging⚠')).toBeInTheDocument()
  })
})

// kindred#2891: Stats.AidLedgerWarnings (pocketbase/sync/orchestrator.go) is warn-only, so a run
// with aid-ledger data-quality warnings still reads as a clean success unless the Aid Ledger card
// shows the count. Mirrors the #2161 lodging⚠ badge.
describe('SyncTab aid ledger warnings badge (#2891)', () => {
  afterEach(() => {
    aidPostingsStatus = idleStatus
  })

  const aidLedgerCard = () => {
    const heading = screen.getByText('Aid Ledger', { selector: 'div' })
    const card = heading.closest('.flex.flex-col')
    if (!card) throw new Error('could not find Aid Ledger card')
    return card as HTMLElement
  }

  it('renders an aid⚠ badge when aid_ledger_warnings is positive', () => {
    aidPostingsStatus = {
      status: 'success',
      summary: { created: 0, updated: 0, skipped: 0, errors: 0, aid_ledger_warnings: 3 },
    }

    renderSyncTab()

    expect(within(aidLedgerCard()).getByText('3 aid⚠')).toBeInTheDocument()
  })

  it.each([
    ['zero', { aid_ledger_warnings: 0 }],
    ['absent', {}],
  ])('renders no aid⚠ badge when aid_ledger_warnings is %s', (_label, extra) => {
    aidPostingsStatus = {
      status: 'success',
      summary: { created: 0, updated: 0, skipped: 0, errors: 0, ...extra },
    }

    renderSyncTab()

    expect(within(aidLedgerCard()).queryByText(/aid⚠/)).not.toBeInTheDocument()
  })
})

// Regression test for #2284: Stats.Rejected is the new counter for per-record transform
// failures — one upstream record that could not be turned into a PocketBase row. It is
// warn-only for its first season, so it never fails a run; that makes surfacing it the ONLY
// way an operator learns it is climbing. A counter nobody can see is the bug this campaign
// is about, one level up.
describe('SyncTab rejected-records badge (#2284)', () => {
  afterEach(() => {
    strandedAssignmentCleanupStatus = idleStatus
  })

  it('renders a rejected badge when rejected is positive, on a run that otherwise succeeded', () => {
    strandedAssignmentCleanupStatus = {
      status: 'success',
      summary: {
        created: 12,
        updated: 0,
        skipped: 0,
        errors: 0,
        rejected: 7,
      },
    }

    renderSyncTab()

    const heading = screen.getByText('Stranded Assignment Cleanup', { selector: 'div' })
    const card = heading.closest('.flex.flex-col')
    if (!card) throw new Error('could not find Stranded Assignment Cleanup card')

    expect(within(card as HTMLElement).getByText('7 rejected')).toBeInTheDocument()
  })

  it('renders no rejected badge when rejected is zero', () => {
    strandedAssignmentCleanupStatus = {
      status: 'success',
      summary: { created: 12, updated: 0, skipped: 0, errors: 0, rejected: 0 },
    }

    renderSyncTab()

    const heading = screen.getByText('Stranded Assignment Cleanup', { selector: 'div' })
    const card = heading.closest('.flex.flex-col')
    if (!card) throw new Error('could not find Stranded Assignment Cleanup card')

    expect(within(card as HTMLElement).queryByText(/rejected/)).not.toBeInTheDocument()
  })
})

// A dry run computes without writing, yet it is published in the same status slot as a real
// run. The card has to say so, or "historical / success" with would-be counts reads as a sync
// that wrote data.
describe('SyncTab dry-run label', () => {
  afterEach(() => {
    strandedAssignmentCleanupStatus = idleStatus
  })

  const cardFor = () => {
    renderSyncTab()
    const heading = screen.getByText('Stranded Assignment Cleanup', { selector: 'div' })
    const card = heading.closest('.flex.flex-col')
    if (!card) throw new Error('could not find Stranded Assignment Cleanup card')
    return card as HTMLElement
  }

  it('labels a run that was a dry run', () => {
    strandedAssignmentCleanupStatus = {
      status: 'success',
      dry_run: true,
      summary: { created: 12, updated: 0, skipped: 0, errors: 0 },
    }
    expect(within(cardFor()).getByText('Dry run')).toBeInTheDocument()
  })

  it('shows no label on a real run', () => {
    strandedAssignmentCleanupStatus = {
      status: 'success',
      summary: { created: 12, updated: 0, skipped: 0, errors: 0 },
    }
    expect(within(cardFor()).queryByText('Dry run')).not.toBeInTheDocument()
  })
})

// Regression test for #2295. Stats.Rejected can exist ONLY inside SubStats: `persons` is a
// combined sync that populates households through its own Stats and reports them as
// sub_stats.households (persons.go GetStats), and the household half is where the
// reclassified reject site lives. Nothing folds that nested count into the parent's, so a
// card that renders summary.rejected alone shows no badge at all for the one service whose
// rejections the campaign actually produces first.
//
// This is the same hole the backend closed in totalInfrastructureErrors, one layer out: the
// count exists, it is warn-only so nothing else surfaces it, and the operator never sees it.
describe('SyncTab nested rejected records (#2295)', () => {
  afterEach(() => {
    personsStatus = idleStatus
    staffLookupsStatus = idleStatus
  })

  function cardByTitle(name: string, selector: 'div' | 'span') {
    const heading = screen.getByText(name, { selector })
    const card = heading.closest('.flex.flex-col')
    if (!card) throw new Error(`could not find card for ${name}`)
    return card as HTMLElement
  }

  it('renders a sub-entity rejected count the parent never counted', () => {
    personsStatus = {
      status: 'success',
      summary: {
        created: 120,
        updated: 0,
        skipped: 0,
        errors: 0,
        rejected: 0,
        sub_stats: {
          households: { created: 40, updated: 0, skipped: 0, errors: 0, rejected: 4 },
        },
      },
    }

    renderSyncTab()

    expect(within(cardByTitle('Persons', 'div')).getByText('4 rejected')).toBeInTheDocument()
  })

  it('adds the parent and sub-entity counts together', () => {
    personsStatus = {
      status: 'success',
      summary: {
        created: 120,
        updated: 0,
        skipped: 0,
        errors: 0,
        rejected: 3,
        sub_stats: {
          households: { created: 40, updated: 0, skipped: 0, errors: 0, rejected: 4 },
        },
      },
    }

    renderSyncTab()

    expect(within(cardByTitle('Persons', 'div')).getByText('7 rejected')).toBeInTheDocument()
  })

  it('renders no badge when the parent and every sub-entity are clean', () => {
    personsStatus = {
      status: 'success',
      summary: {
        created: 120,
        updated: 0,
        skipped: 0,
        errors: 0,
        rejected: 0,
        sub_stats: {
          households: { created: 40, updated: 0, skipped: 0, errors: 0, rejected: 0 },
        },
      },
    }

    renderSyncTab()

    expect(within(cardByTitle('Persons', 'div')).queryByText(/rejected/)).not.toBeInTheDocument()
  })

  // The global-sync-type block is a second, separately written card with its own copy of the
  // badge markup. staff_lookups is one of the services this PR reclassifies, and it sweeps
  // three collections, so leaving the aggregate out of this path would hide exactly the
  // counts #2295 exists to surface.
  it('aggregates on the global sync card path too', () => {
    staffLookupsStatus = {
      status: 'success',
      summary: {
        created: 6,
        updated: 0,
        skipped: 0,
        errors: 0,
        rejected: 2,
        sub_stats: {
          positions: { created: 3, updated: 0, skipped: 0, errors: 0, rejected: 5 },
        },
      },
    }

    renderSyncTab()
    // The global block ships collapsed, so the second card path only mounts once
    // "Global Definitions" is open.
    fireEvent.click(screen.getByText('Global Definitions'))

    expect(within(cardByTitle('Staff Lookups', 'span')).getByText('7 rejected')).toBeInTheDocument()
  })
})

// kindred#3197 (owner ruling 2026-12-09): the Persons card names what the run changed beyond
// persons -- households (retired ones counted apart from persons), household links, attendee
// links and aid adults. Before, the card showed only the persons counts, so a run that changed
// only household links showed nothing at all. Skipped rows are left to the toast: every run
// skips most households, and the card would carry that line all day.
describe('SyncTab Persons card names its sub-entity changes (#3197)', () => {
  afterEach(() => {
    personsStatus = idleStatus
  })

  function personsCard() {
    const heading = screen.getByText('Persons', { selector: 'div' })
    const card = heading.closest('.flex.flex-col')
    if (!card) throw new Error('could not find the Persons card')
    return card as HTMLElement
  }

  it('shows household links on a run that changed nothing else', () => {
    personsStatus = {
      status: 'success',
      summary: {
        created: 0,
        updated: 0,
        skipped: 900,
        errors: 0,
        sub_stats: {
          households: { created: 0, updated: 0, skipped: 400, errors: 0 },
          person_household_relations: { created: 0, updated: 3, skipped: 0, errors: 0 },
        },
      },
    }

    renderSyncTab()

    expect(within(personsCard()).getByText('Household links: 3 updated')).toBeInTheDocument()
    expect(within(personsCard()).queryByText(/^Households:/)).not.toBeInTheDocument()
  })

  it('shows retired households apart from the persons updated count', () => {
    personsStatus = {
      status: 'success',
      summary: {
        created: 0,
        updated: 2,
        skipped: 900,
        errors: 0,
        sub_stats: {
          households: { created: 1, updated: 0, skipped: 400, errors: 0 },
          households_retired: { created: 0, updated: 2, skipped: 0, errors: 0 },
          attendee_person_relations: { created: 0, updated: 1, skipped: 0, errors: 0 },
          aid_household_adults: { created: 0, updated: 4, skipped: 0, errors: 0 },
        },
      },
    }

    renderSyncTab()

    const card = within(personsCard())
    expect(card.getByText('2 upd')).toBeInTheDocument()
    expect(card.getByText('Households: 1 created, 2 retired')).toBeInTheDocument()
    expect(card.getByText('Attendee links: 1 updated')).toBeInTheDocument()
    expect(card.getByText('Aid adults: 4 updated')).toBeInTheDocument()
  })
})

// Regression test for #2267: Stats.DuplicateStaffStatus (pocketbase/sync/orchestrator.go) is
// the new counter for staff records dropped because the same person appeared under more than
// one CampMinder status in one run. Before the fix there was no counter at all and the only
// trace was a slog.Debug line invisible at the default LOG_LEVEL=INFO — a counter nobody can
// see on the Sync tab is the same class of bug #2284's rejected badge fixed, one field over.
describe('SyncTab duplicate staff status badge (#2267)', () => {
  afterEach(() => {
    staffStatus = idleStatus
  })

  function staffCard() {
    const heading = screen.getByText('Staff', { selector: 'div' })
    const card = heading.closest('.flex.flex-col')
    if (!card) throw new Error('could not find Staff card')
    return card as HTMLElement
  }

  it('renders a duplicate-status badge when duplicate_staff_status is positive', () => {
    staffStatus = {
      status: 'success',
      summary: {
        created: 5,
        updated: 0,
        skipped: 0,
        errors: 0,
        duplicate_staff_status: 2,
      },
    }

    renderSyncTab()

    expect(within(staffCard()).getByText('2 dup status')).toBeInTheDocument()
  })

  it('renders no duplicate-status badge when duplicate_staff_status is zero or absent', () => {
    staffStatus = {
      status: 'success',
      summary: { created: 5, updated: 0, skipped: 0, errors: 0 },
    }

    renderSyncTab()

    expect(within(staffCard()).queryByText(/dup status/)).not.toBeInTheDocument()
  })
})

// P-25: Stats.NoCamperDetails counts attendees CampMinder returned with no CamperDetails,
// who therefore get no persons row. A counter the Sync tab does not show is the #2284 bug.
describe('SyncTab no-CamperDetails badge (P-25)', () => {
  afterEach(() => {
    personsStatus = idleStatus
  })

  function cardByTitle(name: string, selector: 'div' | 'span') {
    const heading = screen.getByText(name, { selector })
    const card = heading.closest('.flex.flex-col')
    if (!card) throw new Error(`could not find card for ${name}`)
    return card as HTMLElement
  }

  it('renders a badge on the Persons card when no_camper_details is positive', () => {
    personsStatus = {
      status: 'success',
      summary: {
        created: 5,
        updated: 0,
        skipped: 0,
        errors: 0,
        no_camper_details: 3,
        not_returned: 2,
      },
    }
    renderSyncTab()
    expect(within(cardByTitle('Persons', 'div')).getByText('3 no details')).toBeInTheDocument()
    expect(within(cardByTitle('Persons', 'div')).getByText('2 not returned')).toBeInTheDocument()
  })

  it('renders no badge when no_camper_details is zero or absent', () => {
    personsStatus = {
      status: 'success',
      summary: { created: 5, updated: 0, skipped: 0, errors: 0 },
    }
    renderSyncTab()
    expect(
      within(cardByTitle('Persons', 'div')).queryByText(/no details|not returned/)
    ).not.toBeInTheDocument()
  })
})

// Regression test for kindred#2356 (review follow-up): the Sync tab's persistent per-service
// badge row rendered every other special counter (rejected, duplicate_staff_status,
// already_processed, prod_audit_warnings, lodging_prod_audit_warnings) but not the new
// skipped_values -- and since the fix moved camper_transportation/staff_applications off
// Stats.Skipped entirely, their "skip" badge went permanently blank with no replacement. An
// operator who doesn't catch the 5-second toast has no on-screen signal at all that field
// values were discarded.
describe('SyncTab skipped-values badge (kindred#2356)', () => {
  afterEach(() => {
    camperTransportationStatus = idleStatus
  })

  function transportationCard() {
    const heading = screen.getByText('Transportation', { selector: 'div' })
    const card = heading.closest('.flex.flex-col')
    if (!card) throw new Error('could not find Transportation card')
    return card as HTMLElement
  }

  it('renders a values-skipped badge when skipped_values is positive', () => {
    camperTransportationStatus = {
      status: 'success',
      summary: { created: 10, updated: 0, skipped: 0, errors: 0, skipped_values: 557 },
    }

    renderSyncTab()

    expect(within(transportationCard()).getByText('557 val skip')).toBeInTheDocument()
  })

  it('renders no values-skipped badge when skipped_values is zero or absent', () => {
    camperTransportationStatus = {
      status: 'success',
      summary: { created: 10, updated: 0, skipped: 0, errors: 0 },
    }

    renderSyncTab()

    expect(within(transportationCard()).queryByText(/val skip/)).not.toBeInTheDocument()
  })
})

// kindred#2593: three jobs the backend runs only via daily cron -- never through any
// individual POST route -- get status-visible cards, but their Run button would throw
// "Unknown sync type" (or, if that check were bypassed, 404 against a route that does not
// exist) the moment it was clicked. Giving them the generic Run button back would be a new
// bug, not a fix, so their cards render without one.
describe('SyncTab jobs with no manual trigger (kindred#2593)', () => {
  it('renders a card for the bounded family-camp person custom-values job with no Run button', () => {
    renderSyncTab()

    const card = getCard('Person CV (FC)')
    expect(within(card).queryByRole('button', { name: /run/i })).not.toBeInTheDocument()
  })

  it('renders a card for the bounded family-camp household custom-values job with no Run button', () => {
    renderSyncTab()

    const card = getCard('Household CV (FC)')
    expect(within(card).queryByRole('button', { name: /run/i })).not.toBeInTheDocument()
  })

  it('renders a card for reconcile_request_lifecycle with no Run button', () => {
    renderSyncTab()

    const card = getCard('Reconcile Lifecycle')
    expect(within(card).queryByRole('button', { name: /run/i })).not.toBeInTheDocument()
  })
})

// kindred#2593: YEAR_SYNC_TYPES had zero entries with `phase: 'export'`, so the Export phase
// section rendered nothing at all -- `getSyncTypesByPhase('export', ...)` always returned []
// and SyncTab's phase loop returns null for an empty phase (`if (types.length === 0) return
// null`). multi_workbook_export had a working POST route and toast/invalidation coverage the
// whole time; it just never got a card. This is the regression test for the section existing
// and its Run button actually working (unlike the three no-manual-trigger jobs above).
describe('SyncTab Export phase now has a card (kindred#2593)', () => {
  it('renders a Sheets Export card with an enabled Run button', () => {
    renderSyncTab()

    expect(getCardRunButton('Sheets Export')).not.toBeDisabled()
  })
})

// kindred#2593: removing the card's Run button is only half a "no manual trigger" -- the same
// page's Full-mode service <select> is the other half, and it POSTs
// /api/custom/sync/run?service=<id>.
//
// When this was written that endpoint had no service whitelist at all, so this filter was the
// only thing stopping it: person_custom_values_family_camp and its household sibling ARE
// registered services (orchestrator.go), and an option for either would really have run the
// bounded family-camp cohort that phaseExecutionJobs deliberately drops from an
// admin-triggered run (#2489/#2491 Face C, ~11.5 min of rate-limited CampMinder quota re-spent
// on values the daily cron refreshed minutes earlier). handleUnifiedSync now rejects a job
// declaring no TriggerIndividualRoute with a 400 (#2608), which makes this defence in depth
// rather than the only defence -- and still worth asserting, because offering a user an option
// that can only fail is its own bug.
describe('SyncTab service dropdown offers only triggerable jobs (kindred#2593)', () => {
  it('omits every job whose card has no Run button', async () => {
    renderSyncTab()

    const offered = await aidOptions('Service')
    const noManualTrigger = YEAR_SYNC_TYPES.filter((t) => !hasManualTrigger(t)).map((t) => t.name)

    expect(noManualTrigger.length).toBeGreaterThan(0)
    for (const name of noManualTrigger) {
      expect(offered).not.toContain(name)
    }
  })

  it('still offers the jobs that do have a route, including the newly carded export', async () => {
    renderSyncTab()

    const offered = await aidOptions('Service')
    expect(offered).toContain('All Services')
    expect(offered).toContain('Sheets Export')
    expect(offered).toContain('Persons')
  })
})

// kindred#2593: the year-change reset named bunk_requests/process_requests literally, while
// five YEAR_SYNC_TYPES entries now carry syncedSeasonsOnly. A selection that survives the switch
// is not merely stale: the option disappears from the <select> while `syncService` still holds
// it, so Run Sync POSTs a current-year-only service against a historical year.
describe('SyncTab clears a current-year-only service on year change (kindred#2593)', () => {
  // 2025 is outside the synced seasons [2027, 2026]; 2026 is the prior synced season and keeps its cards.
  const selectHistoricalYear = () => pickSeason('2025')

  it('submits All Services when the selected service was current-year-only', async () => {
    unifiedSyncMutate.mockClear()
    renderSyncTab()

    await pickService(nameOfJob('bunk_requests'))
    await selectHistoricalYear()
    fireEvent.click(screen.getByRole('button', { name: /run sync/i }))

    expect(unifiedSyncMutate).toHaveBeenCalledWith(
      expect.objectContaining({ year: 2025, service: 'all' })
    )
  })

  // The nav bar's own season picker moves the tab too, without passing through the header's.
  it('falls back to All Services when the season changes from outside the tab', async () => {
    unifiedSyncMutate.mockClear()
    seasonStatusFields = { _configured_year: 2027, _synced_years: [2027, 2026] }
    const { rerenderSyncTab } = renderSyncTab()
    await pickService(nameOfJob('bunk_requests'))

    try {
      currentYearMock = 2025
      rerenderSyncTab()

      expect(aidPicked('Service')).toBe('All Services')
      fireEvent.click(screen.getByRole('button', { name: /run sync/i }))
      expect(unifiedSyncMutate).toHaveBeenCalledWith(
        expect.objectContaining({ year: 2025, service: 'all' })
      )
    } finally {
      currentYearMock = 2027
      seasonStatusFields = {}
    }
  })

  // The nav bar already hid the pick, so the header read All Services; a later season change must not bring it back.
  it.each([
    ['the header picks another past season on the way back', ['2024', '2027']],
    ['the header goes straight back to a season that offers it', ['2027']],
    ['the nav bar goes back itself', []],
  ])('forgets a pick the nav bar had hidden when %s', async (_how, picks) => {
    unifiedSyncMutate.mockClear()
    seasonStatusFields = { _configured_year: 2027, _synced_years: [2027, 2026] }
    const { rerenderSyncTab } = renderSyncTab()
    await pickService(nameOfJob('bunk_requests'))

    try {
      currentYearMock = 2025
      rerenderSyncTab()
      for (const year of picks) await pickSeason(year)
      if (picks.length === 0) {
        currentYearMock = 2027
        rerenderSyncTab()
      }

      expect(aidPicked('Service')).toBe('All Services')
      fireEvent.click(screen.getByRole('button', { name: /run sync/i }))
      expect(unifiedSyncMutate).toHaveBeenCalledWith(
        expect.objectContaining({ year: 2027, service: 'all' })
      )
    } finally {
      currentYearMock = 2027
      seasonStatusFields = {}
    }
  })

  it('keeps a service that is valid for historical years', async () => {
    unifiedSyncMutate.mockClear()
    renderSyncTab()

    await pickService(nameOfJob('persons'))
    await selectHistoricalYear()
    fireEvent.click(screen.getByRole('button', { name: /run sync/i }))

    expect(unifiedSyncMutate).toHaveBeenCalledWith(
      expect.objectContaining({ year: 2025, service: 'persons' })
    )
  })
})

// kindred#2600: the Sync tab's Custom Values phase header read "(4 jobs)" directly above a
// Run Phase button that only starts 2 -- the two bounded family-camp custom-values variants
// are members of the phase (GetJobsForPhase) but are never started by an admin phase run
// (phaseExecutionJobs, kindred#2489). The header keeps counting membership; the button must
// count what it actually starts.
describe('SyncTab phase header counts membership, button counts what it starts (#2600)', () => {
  afterEach(() => {
    syncPhasesData = undefined
  })

  // Scoped to the Custom Values header: another phase can hold four jobs too (Process does,
  // since kindred#2759 added the Jotform pull), and an unscoped "(4 jobs)" then matches both.
  function customValuesJobCount() {
    const headerRow = screen.getByText('Custom Values').closest('div')
    if (!headerRow) throw new Error('could not find Custom Values phase header row')
    return within(headerRow as HTMLElement).getByText('(4 jobs)')
  }

  it('counts membership in the header and what it starts on the button', () => {
    syncPhasesData = {
      phases: [
        {
          id: 'expensive',
          name: 'Custom Values',
          description: '1 API call per entity',
          jobs: [
            'person_custom_values',
            'household_custom_values',
            'person_custom_values_family_camp',
            'household_custom_values_family_camp',
          ],
          run_jobs: ['person_custom_values', 'household_custom_values'],
        },
      ],
    }

    renderSyncTab()

    expect(screen.getByText('Custom Values')).toBeInTheDocument()
    expect(customValuesJobCount()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Run Phase \(2\)/ })).toBeInTheDocument()
  })

  it('falls back to a plain "Run Phase" button before the count arrives', () => {
    syncPhasesData = undefined

    renderSyncTab()

    expect(customValuesJobCount()).toBeInTheDocument()
    // The header row's Run Phase button (not the top quick-action one, which never had a
    // count and is a separate control) has no "(N)" suffix while the count is unknown.
    const headerRow = screen.getByText('Custom Values').closest('div')
    if (!headerRow) throw new Error('could not find Custom Values phase header row')
    expect(
      within(headerRow as HTMLElement).getByRole('button', { name: 'Run Phase' })
    ).toBeInTheDocument()
  })

  it('survives a null run_jobs instead of taking the tab down (#2600 review)', () => {
    // Go marshals a nil slice as JSON null, and inPhaseWithTrigger returns nil for a phase
    // with no TriggerPhaseRun job. The payload is cast, not validated, so an unguarded
    // `phase.run_jobs.length` would throw inside a render-time memo and unmount the whole Sync
    // tab -- a worse failure than the missing count this feature exists to supply.
    syncPhasesData = {
      phases: [
        { id: 'expensive', name: 'Custom Values', description: '', jobs: [], run_jobs: null },
      ],
    }

    renderSyncTab()

    // The tab still renders, and the button degrades to its plain label rather than vanishing.
    expect(customValuesJobCount()).toBeInTheDocument()
    const headerRow = screen.getByText('Custom Values').closest('div')
    if (!headerRow) throw new Error('could not find Custom Values phase header row')
    expect(
      within(headerRow as HTMLElement).getByRole('button', { name: 'Run Phase' })
    ).toBeInTheDocument()
  })
})

// Regression test: on a hard refresh, CurrentYearContext deliberately reports currentYear = 0
// until the backend's `_configured_year` loads (CurrentYearContext.tsx). SyncTab used to snapshot
// that into local state with `useState(currentYear)`, so once currentYear later resolved to the
// real year the component's own syncYear stayed frozen at 0 forever -- 0 !== the real year, so
// every syncedSeasonsOnly type (all four Process-phase cards) vanished from the page, and any card
// whose Run button calls `<hook>.mutate(syncYear)` would have submitted a sync for year 0.
// Navigating to the tab from elsewhere never hit this because currentYear is already resolved by
// the time SyncTab mounts.
describe('SyncTab tracks the live year after CurrentYearContext resolves post-refresh', () => {
  afterEach(() => {
    currentYearMock = 2027
  })

  it('shows the Process phase and its cards once currentYear resolves from 0 to the real year', () => {
    currentYearMock = 0
    const { rerenderSyncTab } = renderSyncTab()

    currentYearMock = 2026
    rerenderSyncTab()

    expect(screen.getByText('Process')).toBeInTheDocument()
    expect(getCard('Intake Requests')).toBeInTheDocument()
  })

  it('fires a per-card Run with the resolved year, never the year-0 the component mounted with', () => {
    currentYearMock = 0
    const { rerenderSyncTab } = renderSyncTab()

    currentYearMock = 2026
    rerenderSyncTab()

    notPending.mutate.mockClear()
    fireEvent.click(getCardRunButton('Staff Skills'))

    expect(notPending.mutate).toHaveBeenCalledWith(2026)
    expect(notPending.mutate).not.toHaveBeenCalledWith(0)
  })
})

// Companion test: the fix must keep a user's manual historical-year pick working exactly as
// before -- it must not turn syncYear into something that always tracks currentYear regardless
// of the selector.
describe('SyncTab still hides current-year-only types when a user manually picks a historical year', () => {
  afterEach(() => {
    currentYearMock = 2027
  })

  it('hides the Process phase after selecting a year outside the synced seasons', async () => {
    renderSyncTab()

    expect(screen.getByText('Process')).toBeInTheDocument()

    await pickSeason('2026')

    // 2026 is the prior synced season at currentYear 2027, so it keeps its cards; 2025 is not.
    expect(screen.getByText('Process')).toBeInTheDocument()

    await pickSeason('2025')

    expect(screen.queryByText('Process')).not.toBeInTheDocument()
  })

  it('goes back to tracking the live year when the user re-selects the current year', async () => {
    const { rerenderSyncTab } = renderSyncTab()

    await pickSeason('2026')
    await pickSeason('2027')

    // The season rolls over while the tab is open: a re-selected current year must follow it,
    // not stay pinned as a historical override that hides the current-year-only cards.
    currentYearMock = 2028
    rerenderSyncTab()

    expect(screen.getByText('Process')).toBeInTheDocument()
  })
})

describe('SyncTab season line and prior-season cards', () => {
  afterEach(() => {
    seasonStatusFields = {}
    currentYearMock = 2027
  })

  it('shows the season and that it rolls over each Oct 15', async () => {
    seasonStatusFields = {
      _configured_year: 2027,
      _synced_years: [2027, 2026],
      _season_source: 'rule',
    }
    renderSyncTab()
    expect(await screen.findByText(/Season 2027 · rolls over each Oct 15/)).toBeInTheDocument()
    // The line under the header is the season's and the running jobs': Refresh Cache moved up beside Run Sync.
    const row = screen.getByText(/Season 2027 · rolls over each Oct 15/).parentElement
    expect(row).not.toContainElement(screen.getByRole('button', { name: 'Refresh Cache' }))
  })

  it('says when the season is pinned by the env var', async () => {
    currentYearMock = 2026
    seasonStatusFields = {
      _configured_year: 2026,
      _synced_years: [2026, 2025],
      _season_source: 'override',
    }
    renderSyncTab()
    expect(
      await screen.findByText(/Season 2026 · pinned by CAMPMINDER_SEASON_ID/)
    ).toBeInTheDocument()
  })

  it('renders no season line when the backend does not report a source', () => {
    renderSyncTab()
    expect(screen.queryByText(/Season 2027/)).not.toBeInTheDocument()
  })

  it('shows syncedSeasonsOnly cards for the prior season too', async () => {
    seasonStatusFields = {
      _configured_year: 2027,
      _synced_years: [2027, 2026],
      _season_source: 'rule',
    }
    renderSyncTab()
    await pickSeason('2026')
    expect(await screen.findByText('Jotform Submissions', { selector: 'div' })).toBeInTheDocument()
  })
})

// Plan Review Focus 1: a card run while the tab shows the prior season syncs that season. The
// hooks decide whether `year` reaches the URL (only when it is not the primary); the tab's job
// is to hand them the year it is showing.
describe('SyncTab card runs carry the season being viewed', () => {
  afterEach(() => {
    notPending.mutate.mockClear()
    seasonStatusFields = {}
  })

  async function showPriorSeason() {
    seasonStatusFields = { _configured_year: 2027, _synced_years: [2027, 2026] }
    renderSyncTab()
    await pickSeason('2026')
  }

  it('runs an individual sync for the season on screen', async () => {
    await showPriorSeason()
    fireEvent.click(getCardRunButton('Jotform Submissions'))
    expect(notPending.mutate).toHaveBeenCalledWith({ syncType: 'jotform_submissions', year: 2026 })
  })

  it('runs an on-demand custom-values sync for the season on screen', async () => {
    await showPriorSeason()
    fireEvent.click(getCardRunButton('Person CV'))
    expect(notPending.mutate).toHaveBeenCalledWith({
      syncType: 'person_custom_values',
      session: 'all',
      debug: false,
      year: 2026,
    })
  })
})

// Scan fix (#3211): the scheduled runs sync two seasons, and each Manage > Sync card shows its
// job's last run. The tab asks the status for the season it is viewing, so the prior season's
// nightly run no longer stands in for the primary's on every card.
describe('SyncTab asks for the status of the season it is viewing', () => {
  afterEach(() => {
    toastsViewedYears = []
    seasonStatusFields = {}
    currentYearMock = 2027
  })

  it('passes the viewed year, and follows the year selector', async () => {
    seasonStatusFields = { _configured_year: 2027, _synced_years: [2027, 2026] }
    renderSyncTab()
    expect(toastsViewedYears.at(-1)).toBe(2027)

    await pickSeason('2026')
    expect(toastsViewedYears.at(-1)).toBe(2026)
  })
})

// Scan fix (#3211): staff remembered on the prior season (ruling 7) must still be able to pick
// the primary in the tab's own year selector. Its options run from the primary down, as the
// global picker's do, not from the year being viewed.
describe('SyncTab year selector reaches the current season', () => {
  afterEach(() => {
    seasonStatusFields = {}
    currentYearMock = 2027
  })

  it('lists the primary when the tab opens on the prior season', async () => {
    currentYearMock = 2026 // remembered on 2026
    seasonStatusFields = { _configured_year: 2027, _synced_years: [2027, 2026] }
    renderSyncTab()

    const options = await aidOptions('Season')
    expect(options[0]).toBe('2027')
    expect(options.filter((v) => v === '2026')).toHaveLength(1)
    expect(aidPicked('Season')).toBe('2026')

    await pickSeason('2027')
    expect(aidPicked('Season')).toBe('2027')
  })
})

describe('SyncTab Sessions card lineage audit', () => {
  // The not-loaded warning matters most on a deployment that has never synced sessions, so the
  // lines must not depend on the card having a run.
  it('shows the audit lines on a Sessions card that has not run yet', () => {
    renderSyncTab()
    const card = getCard('Sessions')
    expect(within(card).getByText('Not run yet')).toBeInTheDocument()
    expect(within(card).getByText('lineage audit lines')).toBeInTheDocument()
  })
})

describe('SyncTab Assignments card, summers with no cabins', () => {
  afterEach(() => {
    seasonStatusFields = {}
    vi.restoreAllMocks()
  })

  // The line is about every season, so it stands whatever this season's own card says.
  it('shows the lines on an Assignments card that has not run yet, and nowhere else', () => {
    seasonStatusFields = { bunk_assignments: idleStatus }
    renderSyncTab()
    const card = getCard('Assignments')
    expect(within(card).getByText('Not run yet')).toBeInTheDocument()
    expect(within(card).getByText('missing cabins lines')).toBeInTheDocument()
    expect(screen.getAllByText('missing cabins lines')).toHaveLength(1)
  })

  // The way out of the line is a run for that season, so the line must go when it finishes.
  it.each(['sessions', 'attendees', 'bunk_assignments'])(
    'asks again when a %s run finishes',
    (job) => {
      const run = (end_time: string) => ({ [job]: { status: 'success', end_time } })
      seasonStatusFields = run('2026-12-30T11:20:00Z')
      const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
      const { rerenderSyncTab } = renderSyncTab()
      const asked = () =>
        invalidate.mock.calls.filter(([f]) => f?.queryKey?.[0] === 'missing-cabins').length
      expect(asked()).toBe(0)
      seasonStatusFields = run('2026-12-31T11:20:00Z')
      rerenderSyncTab()
      expect(asked()).toBe(1)
    }
  )
})

// Owner, 2026-12-23 (#3805): the header is one line with no card, at the small size, and a button's colour says what
// it does: solid green runs what is picked, soft green runs one phase, blue only reloads, red stops.
describe('SyncTab header', () => {
  afterEach(() => {
    seasonStatusFields = {}
  })

  const header = () => screen.getByTestId('sync-header')
  const namesIn = (scope: HTMLElement) =>
    within(scope)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? b.textContent.trim())
  const solidGreen = () =>
    screen.getAllByRole('button').filter((b) => b.classList.contains('bg-forest-700'))
  const running = {
    _daily_sync_running: true,
    _historical_sync_running: false,
    _cancelable: true,
  }

  it('holds every control on one line, on the page itself', () => {
    renderSyncTab()

    expect(namesIn(header())).toEqual([
      'Full',
      'Phase',
      'Season: 2027',
      'Service: All Services',
      'Refresh Cache',
      'Run Sync',
    ])
    expect(within(header()).getAllByRole('checkbox')).toHaveLength(2)
    expect(header().closest('.bg-card')).toBeNull()
    expect(header().querySelector('select')).toBeNull()
  })

  // Measured at 375px: the longest job name put the three controls 72px past the header's right edge.
  it('lets the switch and the pickers wrap on a phone', () => {
    renderSyncTab()

    const pickers = screen.getByRole('group', { name: 'Mode' }).parentElement
    expect(pickers).toContainElement(screen.getByRole('button', { name: 'Season: 2027' }))
    expect(pickers).toHaveClass('flex-wrap')
  })

  it('makes the one main button the only solid green one', () => {
    renderSyncTab()

    expect(solidGreen()).toEqual([screen.getByRole('button', { name: 'Run Sync' })])
    expect(screen.getByRole('button', { name: 'Run Sync' })).toHaveClass(KIT_BTN)

    fireEvent.click(screen.getByRole('button', { name: 'Phase' }))
    expect(solidGreen()).toEqual([within(header()).getByRole('button', { name: 'Run Phase' })])
  })

  it('draws every Run Phase button down the page in soft green', () => {
    renderSyncTab()

    const phases = screen.getAllByRole('button', { name: 'Run Phase' })
    expect(phases.length).toBeGreaterThan(3)
    for (const button of phases) expect(button).toHaveClass(KIT_BTN_SOFT)
  })

  it('gives Refresh Cache the white button with a blue icon', () => {
    renderSyncTab()

    const refresh = screen.getByRole('button', { name: 'Refresh Cache' })
    expect(refresh).toHaveClass(KIT_BTN2)
    // The icon takes the colour around it, so it stays blue while it spins.
    expect(refresh.querySelector('svg')?.closest('.text-sky-700')).toHaveClass('dark:text-sky-300')
  })

  // On the left of the group, so the other two never move from under the pointer when a sync starts.
  it('adds Cancel with a red cross in front of the others while a sync runs', () => {
    seasonStatusFields = running
    renderSyncTab()

    expect(namesIn(header()).slice(-3)).toEqual(['Cancel', 'Refresh Cache', 'Run Sync'])
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    expect(cancel).toHaveClass(KIT_BTN2)
    expect(cancel.querySelector('svg')).toHaveClass('text-red-600', 'dark:text-red-400')
  })
})

// Cancel is offered for a full run the server can cancel: tonight's, this season's, last season's
// or an older one's. The status payload always sends both running flags as true or false.
describe('SyncTab Cancel button', () => {
  afterEach(() => {
    seasonStatusFields = {}
  })

  const cancelButton = () => screen.queryByRole('button', { name: 'Cancel' })

  it('shows while an older season syncs', () => {
    seasonStatusFields = {
      _daily_sync_running: false,
      _historical_sync_running: true,
      _cancelable: true,
    }
    renderSyncTab()
    expect(cancelButton()).toBeInTheDocument()
  })

  it('shows during the nightly', () => {
    seasonStatusFields = {
      _daily_sync_running: true,
      _historical_sync_running: false,
      _cancelable: true,
    }
    renderSyncTab()
    expect(cancelButton()).toBeInTheDocument()
  })

  it('goes away once the run was canceled, while its last job finishes', () => {
    seasonStatusFields = {
      _daily_sync_running: true,
      _historical_sync_running: false,
      _cancelable: false,
    }
    renderSyncTab()
    expect(cancelButton()).not.toBeInTheDocument()
  })

  it('does not show for a phase or a single card', () => {
    seasonStatusFields = {
      _daily_sync_running: false,
      _historical_sync_running: false,
      _cancelable: true,
    }
    renderSyncTab()
    expect(cancelButton()).not.toBeInTheDocument()
  })
})

// The import refuses a file older than the notes it would delete, and only a log line said so.
describe('SyncTab says when the import kept newer notes over an older file', () => {
  afterEach(() => {
    seasonStatusFields = {}
  })
  const run = (csv?: Record<string, unknown>) => ({
    status: 'success',
    end_time: '2026-12-24T11:05:00Z',
    summary: {
      created: 0,
      updated: 0,
      skipped: 0,
      errors: 0,
      duration: 0,
      ...(csv && { sub_stats: { csv: { created: 0, updated: 0, skipped: 0, errors: 0, ...csv } } }),
    },
  })
  const refused = {
    refused: { file_uploaded_at: '2026-12-12T17:02:00Z', kept_uploaded_at: '2026-12-20T23:15:00Z' },
  }

  it('on the Intake Requests card only, with both upload times at camp', () => {
    seasonStatusFields = { bunk_requests: run(refused) }
    renderSyncTab()
    const line = screen.getByText(/^Kept the notes from/)
    expect(line).toHaveTextContent(
      /^Kept the notes from the Dec 20, 3:15 PM upload\. The file on this server is older \(Dec 12, 9:02 AM\)\.$/
    )
    expect(line.closest('.flex.flex-col')).toHaveTextContent('Intake Requests')
  })

  it.each([
    ['imported a file', { upload: { uploaded_at: '2026-12-24T11:00:00Z', content_hash: 'new' } }],
    ['found no file', undefined],
  ])('says nothing once a run %s', (_, csv) => {
    seasonStatusFields = { bunk_requests: run(csv) }
    const { container } = renderSyncTab()
    expect(container).not.toHaveTextContent('Kept the notes')
  })

  // After a restart the entry is the last run that SUCCEEDED, so a newer file whose import failed
  // partway comes back as the refusal before it.
  it('says nothing once a later run failed', () => {
    seasonStatusFields = { bunk_requests: { ...run(refused), last_run_failed: true } }
    const { container } = renderSyncTab()
    expect(container).not.toHaveTextContent('Kept the notes')
  })
})

// Every season's stopped run shares ONE row, closed to start: it counts the jobs and never names them.
describe('SyncTab row for runs that stopped early', () => {
  afterEach(() => {
    seasonStatusFields = {}
  })

  const row = () => screen.getByRole('button', { name: /never ran/ })
  // 11:09 UTC is 3:09 AM at camp.
  const canceled = {
    year: 2027,
    reason: 'cancelled',
    never_ran: ['camper_dietary', 'multi_workbook_export', 'some_new_job'],
    stopped_at: '2026-12-23T11:09:00Z',
  }
  const canceledLastSeason = {
    ...canceled,
    year: 2026,
    never_ran: ['staff_skills', 'camper_dietary'],
    stopped_at: '2026-12-23T11:09:20Z',
  }

  it('says one canceled nightly in one closed row, both seasons together', () => {
    seasonStatusFields = { _stopped_runs: [canceled, canceledLastSeason] }
    const { container } = renderSyncTab()

    expect(row()).toHaveTextContent(
      'The 2026 and 2027 syncs were canceled Dec 23, 3:09 AM. 5 jobs never ran.'
    )
    expect(row()).toHaveAttribute('aria-expanded', 'false')
    expect(container).not.toHaveTextContent('some new job')
  })

  // The button takes its line height from the row around it, so the size belongs there, not only on the words.
  it('sets the whole row at the header size, not only its words', () => {
    seasonStatusFields = { _stopped_runs: [canceled] }
    renderSyncTab()

    expect(row().parentElement).toHaveClass(KIT_POPEN_META)
  })

  it('opens to the names, grouped by season, and closes again', () => {
    seasonStatusFields = { _stopped_runs: [canceled, canceledLastSeason] }
    const { container } = renderSyncTab()

    fireEvent.click(row())
    expect(container).toHaveTextContent('2026: Staff Skills, Dietary')
    expect(container).toHaveTextContent('2027: Dietary, Sheets Export, some new job')

    fireEvent.click(row())
    expect(container).not.toHaveTextContent('some new job')
  })

  it('names no job in the closed row, however short the list', () => {
    seasonStatusFields = { _stopped_runs: [{ ...canceled, never_ran: ['some_new_job'] }] }
    const { container } = renderSyncTab()

    expect(row()).toHaveTextContent('The 2027 sync was canceled Dec 23, 3:09 AM. 1 job never ran.')
    expect(container).not.toHaveTextContent('some new job')
  })

  it('stays one row when the seasons stopped at different times, each time inside the fold', () => {
    seasonStatusFields = {
      _stopped_runs: [canceled, { ...canceledLastSeason, stopped_at: '2026-12-22T23:05:00Z' }],
    }
    const { container } = renderSyncTab()

    expect(row()).toHaveTextContent('The 2026 and 2027 syncs were canceled. 5 jobs never ran.')
    fireEvent.click(row())
    expect(container).toHaveTextContent('2026, canceled Dec 22, 3:05 PM: Staff Skills, Dietary')
    expect(container).toHaveTextContent('2027, canceled Dec 23, 3:09 AM: Dietary, Sheets Export')
  })

  it('stays one row when the seasons stopped for different reasons, each reason inside the fold', () => {
    seasonStatusFields = {
      _stopped_runs: [
        { ...canceled, reason: 'time_limit', stopped_at: '2026-12-23T12:30:00Z' },
        canceledLastSeason,
        { ...canceledLastSeason, year: 2024 },
      ],
    }
    const { container } = renderSyncTab()

    expect(row()).toHaveTextContent(
      'The 2024, 2026 and 2027 syncs stopped early. 7 jobs never ran.'
    )
    fireEvent.click(row())
    expect(container).toHaveTextContent('2026, canceled Dec 23, 3:09 AM: Staff Skills')
    expect(container).toHaveTextContent('2027, ran out of time Dec 23, 4:30 AM: Dietary')
  })

  it('shows nothing when no run stopped early', () => {
    seasonStatusFields = { _stopped_runs: [] }
    const { container } = renderSyncTab()
    expect(container).not.toHaveTextContent('never ran')
  })
})

// One bad record a day keeps these jobs waiting all season, and only a log line said so.
describe('SyncTab says when jobs keep waiting for a complete enrollment sync', () => {
  afterEach(() => {
    seasonStatusFields = {}
  })
  const card = (name: string) => {
    const found = screen.getByText(name, { selector: 'div' }).closest('.flex.flex-col')
    if (!found) throw new Error(`no ${name} card`)
    return found
  }

  it('names the cause and what is waiting, on each card it holds', () => {
    seasonStatusFields = { _enrollment_hold: { nights: 4, reason: 'rejected' } }
    renderSyncTab()
    const cause = 'On hold 4 nights in a row. The Attendees sync keeps rejecting records, so '
    expect(card('Process Requests')).toHaveTextContent(
      `${cause}requests for campers who left are not being declined.`
    )
    expect(card('Intake Requests')).toHaveTextContent(
      `${cause}requests from campers who left are not being removed.`
    )
    expect(card('Stranded Assignment Cleanup')).toHaveTextContent(
      `${cause}drafts for campers who left are not being removed.`
    )
    expect(card('Attendees')).not.toHaveTextContent('On hold')
  })

  it.each([
    ['failed', 'keeps failing'],
    ['errors', 'keeps hitting errors'],
    ['removed', 'keeps losing campers'],
  ])('reads a hold for %s as "%s"', (reason, words) => {
    seasonStatusFields = { _enrollment_hold: { nights: 3, reason } }
    renderSyncTab()
    expect(card('Process Requests')).toHaveTextContent(`The Attendees sync ${words}, so`)
  })

  it('says nothing without a hold', () => {
    const { container } = renderSyncTab()
    expect(container).not.toHaveTextContent('On hold')
  })
})

// CampMinder's admins can reword a question at any time, and a job that finds it by name then finds
// nothing (kindred#3710). Until this, only the emptied column said so.
describe('SyncTab says when CampMinder renamed a question', () => {
  afterEach(() => {
    seasonStatusFields = {}
  })
  const goals = {
    cm_id: 1,
    old_name: 'Family Camp-Goals Attending',
    new_name: 'Family Camp-Your Goals',
    day: '2026-12-20',
    read_by: ['family_camp_derived'],
  }
  const adults = {
    cm_id: 2,
    old_name: 'Family Medical-Allergies',
    new_name: 'Allergies',
    day: '2026-12-13',
    read_by: ['analytics', 'camper_dietary', 'family_camp_derived'],
  }
  const shirt = {
    cm_id: 3,
    old_name: 'Shirt Size',
    new_name: 'T-shirt size',
    day: '2026-12-06',
    read_by: [],
  }
  const header = () => screen.getByText('Global Definitions').closest('button')!
  const openGlobals = () => fireEvent.click(header())
  const line = (text: RegExp) => {
    const card = screen
      .getByText('Field Definitions', { selector: 'span' })
      .closest('.flex.flex-col')
    return within(card as HTMLElement).getByText(text)
  }

  it('on the Field Definitions card, with the old name, the new one and the day', () => {
    seasonStatusFields = { _renamed_questions: [goals, adults, shirt] }
    renderSyncTab()
    openGlobals()
    expect(line(/Goals Attending/)).toHaveTextContent(
      'Renamed Dec 20: “Family Camp-Goals Attending”, now “Family Camp-Your Goals”. Weekend Programs looks for it by name.'
    )
    expect(line(/Medical-Allergies/)).toHaveTextContent(
      'Renamed Dec 13: “Family Medical-Allergies”, now “Allergies”. Analytics, Dietary and Weekend Programs look for it by name.'
    )
  })

  it('in amber when a job looks for it by name, in gray and without a job when none does', () => {
    seasonStatusFields = { _renamed_questions: [goals, shirt] }
    renderSyncTab()
    openGlobals()
    expect(line(/Goals Attending/)).toHaveClass('text-amber-600')
    expect(line(/Shirt Size/).textContent).toBe('Renamed Dec 6: “Shirt Size”, now “T-shirt size”.')
    expect(line(/Shirt Size/)).toHaveClass('text-muted-foreground')
  })

  it('with a mark on the closed Global Definitions header, gone once it is open', () => {
    seasonStatusFields = { _renamed_questions: [goals, shirt] }
    renderSyncTab()
    expect(within(header()).getByText('2 questions renamed')).toHaveClass('bg-amber-100')
    openGlobals()
    expect(within(header()).queryByText(/renamed/)).not.toBeInTheDocument()
  })

  it('marks the header in gray when nothing in Kindred looks for the question by name', () => {
    seasonStatusFields = { _renamed_questions: [shirt] }
    renderSyncTab()
    expect(within(header()).getByText('1 question renamed')).not.toHaveClass('bg-amber-100')
  })

  it('and says nothing when none was', () => {
    const { container } = renderSyncTab()
    openGlobals()
    expect(container).not.toHaveTextContent(/renamed/i)
  })
})

describe('SyncTab names a queued CSV upload', () => {
  afterEach(() => {
    seasonStatusFields = {}
  })
  it('as an upload, not as the job it starts with', () => {
    seasonStatusFields = {
      _queue: [
        {
          id: 'q1',
          year: 2026,
          type: 'csv_upload',
          service: 'bunk_requests',
          position: 1,
          queued_at: '2026-12-24T10:00:00Z',
        },
      ],
      _queue_length: 1,
    }
    renderSyncTab()
    expect(screen.getByText('CSV upload', { exact: false })).toHaveTextContent('2026·CSV upload')
  })
})

// Owner, 2026-12-26: it showed only while the pointer was on the queued sync.
describe('SyncTab cancels a queued sync', () => {
  afterEach(() => {
    seasonStatusFields = {}
  })

  it('with a small x on each one that always shows', () => {
    const queued = { type: 'unified', service: 'all', queued_at: '2026-12-26T10:00:00Z' }
    seasonStatusFields = {
      _queue: [
        { ...queued, id: 'q1', year: 2026, position: 1 },
        { ...queued, id: 'q2', year: 2025, position: 2 },
      ],
      _queue_length: 2,
    }
    renderSyncTab()

    const crosses = screen.getAllByRole('button', { name: 'Cancel' })
    expect(crosses).toHaveLength(2)
    for (const cross of crosses) expect(cross.className).not.toMatch(/opacity-0|group-hover/)
  })
})

describe('SyncTab Refresh Cache', () => {
  const press = (answer: Promise<unknown>) => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(answer))
    const success = vi.spyOn(toast, 'success').mockReturnValue('')
    const error = vi.spyOn(toast, 'error').mockReturnValue('')
    renderSyncTab()
    fireEvent.click(screen.getByRole('button', { name: /Refresh Cache/ }))
    return { success, error }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('says the cache is cleared once the server has cleared it, not before', async () => {
    let answer: (response: unknown) => void = () => undefined
    const { success, error } = press(new Promise((resolve) => (answer = resolve)))
    expect(success).not.toHaveBeenCalled()

    answer({ ok: true })
    await waitFor(() =>
      expect(success).toHaveBeenCalledWith('Cache cleared - data will refresh', { duration: 3000 })
    )
    expect(error).not.toHaveBeenCalled()
  })

  // Owner, 2026-12-24: between the press and the answer, nothing said it was working.
  it.each([
    ['cleared', { ok: true }],
    ['could not clear', { ok: false, status: 503 }],
  ])(
    'is off, with its icon spinning, until the server has answered that it %s',
    async (_what, response) => {
      let answer: (response: unknown) => void = () => undefined
      press(new Promise((resolve) => (answer = resolve)))
      const refresh = screen.getByRole('button', { name: 'Refresh Cache' })
      expect(refresh).toBeDisabled()
      expect(refresh.querySelector('svg')).toHaveClass('animate-spin')
      expect(screen.getByRole('button', { name: 'Run Sync' })).toBeEnabled()

      fireEvent.click(refresh)
      expect(fetch).toHaveBeenCalledTimes(1)

      answer(response)
      await waitFor(() => expect(refresh).toBeEnabled())
      expect(refresh.querySelector('svg')).not.toHaveClass('animate-spin')
    }
  )

  it('says so when the server could not clear it', async () => {
    const { success, error } = press(Promise.resolve({ ok: false, status: 503 }))
    await waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        'Could not clear the cache, so nothing was refreshed. Try again.'
      )
    )
    expect(success).not.toHaveBeenCalled()
  })
})
