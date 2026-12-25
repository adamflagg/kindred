import { useState, useMemo, useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router'
import { keepSeason } from '../utils/programUrls'
import { Search, Home, X, Settings } from 'lucide-react'
import {
  ListPicker,
  ListPickerButton,
  ListPickerGroup,
  ListPickerOption,
  ListPickerOptions,
} from '../kit/ListPicker'
import { CampMinderIcon } from './icons'
import { StatusBadge } from './StatusBadge'
import { pb } from '../lib/pocketbase'
import { useYear } from '../hooks/useCurrentYear'
import { useSessionFilter } from '../hooks/useSessionFilter'
import { ageText, earliestSessionStart, getDisplayAgeForYear } from '../utils/displayAge'
import { displayCampMinderAge } from '../utils/age'
import { formatGradeName } from '../utils/gradeUtils'
import { getSessionDisplayName, getParentSessionId } from '../utils/sessionDisplay'
import { getGenderIdentityDisplay, getGenderCategory, genderChipTone } from '../utils/genderUtils'
import { sessionNameToUrl } from '../utils/sessionUtils'
import { useVirtualTable } from '../hooks/useVirtualTable'
import { createInclusionFilter, formatFilter } from '../utils/pocketbaseFilters'
import {
  fetchAttendeesWithPersons,
  fetchAssignmentsWithBunks,
  fetchBunksWithPlansForYear,
} from '../utils/pocketbaseDataFetchers'
import { buildCampersFromData, createLookupMaps } from '../utils/transforms'
import {
  filterSummerCampBunks,
  getDropdownSessions,
  getSessionRelationshipsForCamperView,
  getCampersHeadlineNoun,
  splitDropdownSessionsByType,
  resolveScopedSessions,
  FILTER_ALL,
  FILTER_AT_CAMP,
  FILTER_QUESTS,
  FILTER_TEENS,
} from '../utils/allCampersUtils'
import { liveOnly } from '../utils/retired'
import { enrollmentsOf, mergeMultiSessionCampers } from '../utils/mergeMultiSessionCampers'
import type { Enrollment, MergedCamper } from '../utils/mergeMultiSessionCampers'
import type { Camper, Session } from '../types/app-types'
import type { BunksResponse } from '../types/pocketbase-types'
import {
  SUMMER_CAMP_TYPES,
  TEEN_PROGRAM_TYPES,
  isAtCampSession,
  isTeenProgram,
} from '../utils/sessionTypePredicates'
import { buildCsvContent, downloadCsv, todayIso } from '../utils/csvExport'
import { buildCamperRows, CAMPER_CSV_HEADERS } from '../utils/csvExportHelpers'
import { filterSexLabel, filterSexCsvSegment } from '../utils/filterSexFormat'
import { Chip, ChipLink } from '../kit/Chip'
import { CsvButton } from '../kit/CsvButton'
import type { ChipTone } from '../kit/chipLooks'
import { EmptyPanel, LoadingBlock } from '../kit/States'
import { LoadError } from '../kit/QueryGuard'
import { PageBandFrame } from '../kit/PageBand'
import { Card } from '../kit/CardSurface'
import { ToolbarRow } from '../kit/ToolbarParts'
import { ToolbarSearch } from '../kit/ToolbarSearch'
import { BUTTON_LOOK } from '../kit/buttonLooks'

// Helper function to properly case a name
function properCase(str: string | undefined): string {
  if (!str) return ''
  return str
    .split(/(\s+|-)/)
    .map((part) => {
      if (part === ' ' || part === '-' || part === '') return part
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()
    })
    .join('')
}

// Format camper name
function formatCamperName(camper: Camper): string {
  if (!camper.first_name || !camper.last_name) {
    return properCase(camper.name || '')
  }
  return `${properCase(camper.first_name)} ${properCase(camper.last_name)}`
}

// Get preferred name if different from first name
function getPreferredName(camper: Camper): string | null {
  if (!camper.preferred_name || !camper.first_name) return null
  if (camper.preferred_name.toLowerCase() === camper.first_name.toLowerCase()) return null
  return properCase(camper.preferred_name)
}

// Session colors - hash-based for stability across renames/additions
// 8 visually distinct colors (no red/pink overlap) with dark mode support
const SESSION_CHIP_TONES: readonly ChipTone[] = [
  'emerald-100.emerald-800.b-emerald-200.d-emerald-900_40.emerald-300', // Green
  'sky-100.sky-800.b-sky-200.d-sky-900_40.sky-300', // Blue
  'violet-100.violet-800.b-violet-200.d-violet-900_40.violet-300', // Purple
  'amber-100.amber-800.b-amber-200.d-amber-900_40.amber-300', // Orange
  'rose-100.rose-800.b-rose-200.d-rose-900_40.rose-300', // Pink
  'teal-100.teal-800.b-teal-200.d-teal-900_40.teal-300', // Teal
  'slate-100.slate-700.b-slate-200.d-slate-800_60.slate-300', // Gray
  'indigo-100.indigo-800.b-indigo-200.d-indigo-900_40.indigo-300', // Deep blue
]

function sessionChipTone(sessionName: string): ChipTone {
  // Simple hash function - consistent color for any session name
  let hash = 0
  for (let i = 0; i < sessionName.length; i++) {
    hash = (hash << 5) - hash + sessionName.charCodeAt(i)
    hash = hash & hash // Convert to 32-bit integer
  }
  const index = Math.abs(hash) % SESSION_CHIP_TONES.length
  return SESSION_CHIP_TONES[index] ?? 'stone-100.stone-700.b-stone-200.nodark'
}

// Bunk area color with dark mode support
function bunkAreaTone(bunkName: string | undefined): ChipTone | undefined {
  if (!bunkName) return undefined
  if (bunkName.startsWith('B-')) return 'sky-50.sky-700.b-sky-200.d-sky-900_40.sky-300'
  if (bunkName.startsWith('G-')) return 'pink-50.pink-700.b-pink-200.d-pink-900_40.pink-300'
  if (bunkName.startsWith('AG-'))
    return 'purple-50.purple-700.b-purple-200.d-purple-900_40.purple-300'
  return 'stone-50.stone-600.b-stone-200.d-stone-800_60.stone-300'
}

/**
 * A camper with no cabin at all is unassigned, and so is one with no cabin in a session that has cabins this season
 * (owner ruling 2026-12-23). `counts` limits the second half to a picked session.
 */
function isUnassigned(
  camper: MergedCamper,
  cabinSessionCmIds: ReadonlySet<number>,
  counts: (enrollment: Enrollment) => boolean = () => true
): boolean {
  const withoutCabin = enrollmentsOf(camper).filter((e) => e.bunk_pb_id === undefined)
  return (
    withoutCabin.length === enrollmentsOf(camper).length ||
    withoutCabin.some((e) => cabinSessionCmIds.has(e.session_cm_id) && counts(e))
  )
}

export default function AllCampersView() {
  const { search } = useLocation()
  const currentYear = useYear()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [filterSex, setFilterSex] = useState<'all' | 'M' | 'F'>('all')
  // A cabin has its own record each season, so the pick keeps its name to find it in another one.
  const [bunkPick, setBunkPick] = useState({ year: 0, id: 'all', name: '' })
  const [isTableVisible, setIsTableVisible] = useState(false)

  // Auto-focus search on mount
  useEffect(() => {
    const timer = setTimeout(() => {
      searchInputRef.current?.focus()
    }, 150)
    return () => clearTimeout(timer)
  }, [])

  // Keyboard shortcut: "/" to focus search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't trigger if user is typing in an input/textarea
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return
      }
      if (e.key === '/') {
        e.preventDefault()
        searchInputRef.current?.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [])

  // Fetch all valid sessions (summer camp types + teen programs for window-gated teen picker)
  const {
    data: allSessions = [],
    isPending: sessionsPending,
    error: sessionsError,
    isLoadingError: sessionsFailed,
    refetch: refetchSessions,
  } = useQuery({
    queryKey: ['all-sessions', currentYear],
    queryFn: async () => {
      const sessionTypeFilter = createInclusionFilter('session_type', [
        ...SUMMER_CAMP_TYPES,
        ...TEEN_PROGRAM_TYPES,
      ])
      const yearFilter = `year = ${currentYear}`
      const filter = formatFilter(`${sessionTypeFilter} && ${yearFilter}`)

      return pb.collection<Session>('camp_sessions').getFullList({
        filter,
        sort: 'start_date,name',
      })
    },
  })

  // Fetch all campers (summer camp types + teen programs; off-season teen
  // sessions are filtered out downstream via the window-gated dropdownSessions)
  const {
    data: allCampers = [],
    isLoading,
    error: campersError,
    isLoadingError: campersFailed,
    refetch: refetchCampers,
  } = useQuery({
    queryKey: ['all-campers', currentYear],
    queryFn: async () => {
      const sessionTypeFilter = createInclusionFilter('session_type', [
        ...SUMMER_CAMP_TYPES,
        ...TEEN_PROGRAM_TYPES,
      ])
      const yearFilter = `year = ${currentYear}`
      const filter = formatFilter(`${sessionTypeFilter} && ${yearFilter}`)

      const validSessions = await pb.collection<Session>('camp_sessions').getFullList({
        filter,
        sort: 'start_date,name',
      })

      const sessionIds = validSessions.map((s) => s.id)

      if (sessionIds.length === 0) return []

      const [attendees, assignments] = await Promise.all([
        fetchAttendeesWithPersons(sessionIds, currentYear),
        fetchAssignmentsWithBunks(sessionIds, currentYear),
      ])

      if (attendees.length === 0) return []

      const bunksFromAssignments = assignments
        .map((a) => a.expand.bunk)
        .filter((b): b is BunksResponse => b !== undefined)

      const maps = createLookupMaps({
        assignments,
        bunks: bunksFromAssignments,
      })

      return buildCampersFromData(
        attendees,
        maps.assignments,
        maps.bunks,
        maps.assignmentsByEnrollment
      )
    },
  })

  // Nothing to list because a read failed: without the sessions every camper is filtered out. A later refresh that
  // fails keeps the list it had.
  const listError = (campersFailed ? campersError : null) ?? (sessionsFailed ? sessionsError : null)
  const retryList = () => {
    if (campersFailed) void refetchCampers()
    if (sessionsFailed) void refetchSessions()
  }

  // Fetch bunks for filtering
  const { data: bunksData } = useQuery({
    queryKey: ['all-bunks-with-plans', currentYear],
    queryFn: () => fetchBunksWithPlansForYear(currentYear),
    enabled: allSessions.length > 0,
  })

  const allBunks = useMemo(() => {
    if (!bunksData) return []
    return filterSummerCampBunks(bunksData.bunks, bunksData.bunkPlans, allSessions)
  }, [bunksData, allSessions])

  // By type as well as by plan: CampMinder also plans a Quest's trips and a teen program's group, which are not cabins.
  // Until the plans load, or if they fail to, every camp session counts, so nobody who needs a cabin is left out.
  const cabinSessionCmIds = useMemo(() => {
    const planned = bunksData && new Set(bunksData.bunkPlans.map((plan) => plan.session))
    return new Set(
      allSessions
        .filter((s) => isAtCampSession(s) && (planned?.has(s.id) ?? true))
        .map((s) => s.cm_id)
    )
  }, [bunksData, allSessions])

  const filterBunk =
    bunkPick.name === '' || bunkPick.year === currentYear
      ? bunkPick.id
      : (allBunks.find((b) => b.name === bunkPick.name)?.id ?? 'all')
  const setFilterBunk = (id: string) => {
    setBunkPick({ year: currentYear, id, name: allBunks.find((b) => b.id === id)?.name ?? '' })
  }

  const dropdownSessions = useMemo(() => getDropdownSessions(allSessions), [allSessions])
  const {
    value: filterSession,
    setValue: setFilterSession,
    waitingFor,
  } = useSessionFilter(currentYear, dropdownSessions, sessionsPending)
  const sessionRelationships = useMemo(
    () => getSessionRelationshipsForCamperView(allSessions),
    [allSessions]
  )

  const { campSessions, questSessions } = useMemo(
    () => splitDropdownSessionsByType(dropdownSessions),
    [dropdownSessions]
  )

  const teenSessions = useMemo(() => dropdownSessions.filter(isTeenProgram), [dropdownSessions])

  // The dropdown's own session options: a session CampMinder no longer returns is not offered (PERSON-RETIRE,
  // OD-08 "the mix": hidden where staff choose). Scoping and counts keep it, so a camper still enrolled in it stays
  // on the roster.
  const offeredCampSessions = useMemo(() => liveOnly(campSessions), [campSessions])
  const offeredTeenSessions = useMemo(() => liveOnly(teenSessions), [teenSessions])
  const offeredQuestSessions = useMemo(() => liveOnly(questSessions), [questSessions])

  // PocketBase session IDs in scope: every window-gated dropdown session plus
  // its relationship-grouped children (AG sessions under their parent main).
  // Teen sessions are window-gated, so off-season teen sessions are excluded.
  const scopedSessionPbIds = useMemo(() => {
    const ids = new Set<string>()
    for (const session of dropdownSessions) {
      const related = sessionRelationships.get(session.id) ?? [session.id]
      related.forEach((id) => ids.add(id))
    }
    return ids
  }, [dropdownSessions, sessionRelationships])

  // cm_id → PocketBase id lookup for resolving camper enrollments to sessions.
  const sessionPbIdByCmId = useMemo(() => {
    const map = new Map<number, string>()
    for (const s of allSessions) map.set(s.cm_id, s.id)
    return map
  }, [allSessions])

  // A merged row has no single session in context, so a past year's age is
  // read at the camper's earliest session start that year (owner ruling
  // 2026-09-24) — see utils/displayAge.ts.
  const ageDayOf = (camper: MergedCamper) =>
    earliestSessionStart(
      enrollmentsOf(camper).map((e) => allSessions.find((s) => s.cm_id === e.session_cm_id))
    )

  // Drop per-attendee camper records tied to off-season (non-window-gated)
  // sessions — e.g. year-round teen interns — before merge, so they never leak
  // into counts. Raw campers are one-per-enrollment, so a main + off-season-teen
  // person keeps the main record and drops the teen record.
  const summerCampers = useMemo(
    () =>
      allCampers.filter((camper) => {
        const pbId = sessionPbIdByCmId.get(camper.session_cm_id)
        return pbId ? scopedSessionPbIds.has(pbId) : false
      }),
    [allCampers, scopedSessionPbIds, sessionPbIdByCmId]
  )

  // Merge multi-session campers into single entries
  const mergedCampers: MergedCamper[] = useMemo(
    () =>
      mergeMultiSessionCampers(summerCampers, allSessions, (cmId) => cabinSessionCmIds.has(cmId)),
    [summerCampers, allSessions, cabinSessionCmIds]
  )

  const scopedSessions = useMemo(
    () => resolveScopedSessions(filterSession, dropdownSessions),
    [filterSession, dropdownSessions]
  )

  // Filter and sort campers
  const filteredCampers = useMemo(() => {
    let filtered: MergedCamper[] = mergedCampers
    let inPickedSession = (_: Enrollment) => true

    if (searchTerm) {
      const term = searchTerm.toLowerCase()
      filtered = filtered.filter((camper) => {
        const formattedName = formatCamperName(camper)
        if (formattedName.toLowerCase().includes(term)) return true
        if (camper.first_name?.toLowerCase().includes(term)) return true
        if (camper.last_name?.toLowerCase().includes(term)) return true
        if (camper.preferred_name?.toLowerCase().includes(term)) return true
        return camper.name.toLowerCase().includes(term)
      })
    }

    // mergedCampers is already scoped to window-gated dropdown sessions
    // (off-season teens dropped via summerCampers), so FILTER_ALL = show all.
    if (filterSession !== FILTER_ALL) {
      const relatedSessionIds = new Set<string>()
      const addRelated = (session: Session) => {
        const ids = sessionRelationships.get(session.id) ?? [session.id]
        ids.forEach((id) => relatedSessionIds.add(id))
      }
      if (filterSession === FILTER_AT_CAMP) {
        campSessions.forEach(addRelated)
      } else if (filterSession === FILTER_QUESTS) {
        questSessions.forEach(addRelated)
      } else if (filterSession === FILTER_TEENS) {
        teenSessions.forEach(addRelated)
      } else {
        const ids = sessionRelationships.get(filterSession) ?? [filterSession]
        ids.forEach((id) => relatedSessionIds.add(id))
      }
      inPickedSession = (e) => relatedSessionIds.has(sessionPbIdByCmId.get(e.session_cm_id) ?? '')
      filtered = filtered.filter((camper) => enrollmentsOf(camper).some(inPickedSession))
    }

    if (filterSex !== 'all') {
      filtered = filtered.filter((camper) => camper.gender === filterSex)
    }

    // Any of a camper's sessions can match, but only the picked session's when one is picked: a camper
    // with a cabin in Session 2 and none in Session 3 is not unassigned in Session 2.
    if (filterBunk === 'unassigned') {
      filtered = filtered.filter((camper) =>
        isUnassigned(camper, cabinSessionCmIds, inPickedSession)
      )
    } else if (filterBunk !== 'all') {
      filtered = filtered.filter((camper) =>
        enrollmentsOf(camper).some((e) => inPickedSession(e) && e.bunk_pb_id === filterBunk)
      )
    }

    // Sort by name
    filtered.sort((a, b) => formatCamperName(a).localeCompare(formatCamperName(b)))

    return filtered
  }, [
    mergedCampers,
    searchTerm,
    filterSession,
    filterSex,
    filterBunk,
    cabinSessionCmIds,
    sessionRelationships,
    sessionPbIdByCmId,
    campSessions,
    questSessions,
    teenSessions,
  ])

  // The same rule as the Unassigned pick, so the count and the list agree
  const unassignedCount = mergedCampers.filter((camper) =>
    isUnassigned(camper, cabinSessionCmIds)
  ).length

  // Check if any filters are active
  const hasActiveFilters =
    filterSession !== FILTER_ALL || filterSex !== 'all' || filterBunk !== 'all'

  // Virtual scrolling
  const { parentRef, rowVirtualizer } = useVirtualTable({
    data: filteredCampers,
    height: 600,
    rowHeightPreset: 'normal',
    overscan: 15,
  })

  useEffect(() => {
    const timer = setTimeout(() => setIsTableVisible(true), 100)
    return () => clearTimeout(timer)
  }, [])

  const clearAllFilters = () => {
    setFilterSession(FILTER_ALL)
    setFilterSex('all')
    setFilterBunk('all')
    setSearchTerm('')
    searchInputRef.current?.focus()
  }

  return (
    <div className="space-y-4">
      {/* Compact Search Header */}
      <PageBandFrame>
        <ToolbarRow variant="heroBand">
          {/* Search Input */}
          <ToolbarSearch
            variant="heroUnpairedClear"
            ref={searchInputRef}
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search campers..."
            clear={
              searchTerm
                ? {
                    onClick: () => {
                      setSearchTerm('')
                      searchInputRef.current?.focus()
                    },
                  }
                : undefined
            }
          />

          {/* Filter Controls */}
          <div className="flex items-center gap-2">
            <ListPicker value={filterSession} onChange={setFilterSession}>
              <ListPickerButton face="filter">
                {waitingFor ??
                  (filterSession === FILTER_ALL
                    ? 'All Summer'
                    : filterSession === FILTER_AT_CAMP
                      ? 'At Camp'
                      : filterSession === FILTER_QUESTS
                        ? 'Quests'
                        : filterSession === FILTER_TEENS
                          ? 'Teen Programs'
                          : (() => {
                              const session = dropdownSessions.find((s) => s.id === filterSession)
                              return session
                                ? getSessionDisplayName(session, allSessions)
                                : 'Unknown Session'
                            })())}
              </ListPickerButton>
              <ListPickerOptions className="w-auto min-w-[180px]">
                {/* Type groupings */}
                <ListPickerOption value={FILTER_ALL}>All Summer</ListPickerOption>
                <ListPickerOption value={FILTER_AT_CAMP}>At Camp</ListPickerOption>
                {teenSessions.length > 0 && (
                  <ListPickerOption value={FILTER_TEENS}>Teen Programs</ListPickerOption>
                )}
                <ListPickerOption value={FILTER_QUESTS}>Quests</ListPickerOption>

                {/* Camp sessions */}
                {offeredCampSessions.length > 0 && (
                  <ListPickerGroup id="campers-camp-sessions-group-label" label="Camp Sessions">
                    {offeredCampSessions.map((session) => (
                      <ListPickerOption key={session.id} value={session.id}>
                        {getSessionDisplayName(session, allSessions)}
                      </ListPickerOption>
                    ))}
                  </ListPickerGroup>
                )}

                {/* Teen Programs */}
                {offeredTeenSessions.length > 0 && (
                  <ListPickerGroup id="campers-teen-programs-group-label" label="Teen Programs">
                    {offeredTeenSessions.map((session) => (
                      <ListPickerOption key={session.id} value={session.id}>
                        {getSessionDisplayName(session, allSessions)}
                      </ListPickerOption>
                    ))}
                  </ListPickerGroup>
                )}

                {/* Quests */}
                {offeredQuestSessions.length > 0 && (
                  <ListPickerGroup id="campers-quests-group-label" label="Quests">
                    {offeredQuestSessions.map((session) => (
                      <ListPickerOption key={session.id} value={session.id}>
                        {getSessionDisplayName(session, allSessions)}
                      </ListPickerOption>
                    ))}
                  </ListPickerGroup>
                )}
              </ListPickerOptions>
            </ListPicker>

            <ListPicker value={filterSex} onChange={(v) => setFilterSex(v)}>
              <ListPickerButton face="filterPlain">{filterSexLabel(filterSex)}</ListPickerButton>
              <ListPickerOptions className="w-auto min-w-[100px]">
                <ListPickerOption value="all">All</ListPickerOption>
                <ListPickerOption value="M">Boys</ListPickerOption>
                <ListPickerOption value="F">Girls</ListPickerOption>
              </ListPickerOptions>
            </ListPicker>

            <ListPicker value={filterBunk} onChange={setFilterBunk}>
              <ListPickerButton face="filter" className="max-w-40">
                {filterBunk === 'all'
                  ? 'All Bunks'
                  : filterBunk === 'unassigned'
                    ? 'Unassigned'
                    : (allBunks.find((b) => b.id === filterBunk)?.name ?? 'Select...')}
              </ListPickerButton>
              <ListPickerOptions className="w-auto min-w-[140px]">
                <ListPickerOption value="all">All Bunks</ListPickerOption>
                <ListPickerOption value="unassigned">Unassigned</ListPickerOption>
                {allBunks.map((bunk) => (
                  <ListPickerOption key={bunk.id} value={bunk.id}>
                    {bunk.name}
                  </ListPickerOption>
                ))}
              </ListPickerOptions>
            </ListPicker>

            {hasActiveFilters && (
              <button
                onClick={clearAllFilters}
                className={BUTTON_LOOK.redIcon}
                title="Clear filters"
              >
                <X className="h-4 w-4" />
              </button>
            )}

            <Link to="/manage" className={BUTTON_LOOK.onForestIconMd} title="Admin Settings">
              <Settings className="h-4 w-4" />
            </Link>
          </div>
        </ToolbarRow>
      </PageBandFrame>

      {/* Results Section */}
      {listError ? (
        <LoadError label="camper" error={listError} onRetry={retryList} />
      ) : (
        <Card surface="stone" className="overflow-hidden">
          {/* Results Header */}
          <div className="dark:border-border dark:bg-muted/30 flex items-center justify-between border-b border-stone-100 bg-stone-50/50 px-6 py-4">
            <div className="flex items-center gap-3">
              <span className="font-display text-forest-800 dark:text-forest-200 text-2xl font-bold">
                {filteredCampers.length}
              </span>
              <span className="text-stone-500 dark:text-stone-400">
                {getCampersHeadlineNoun(scopedSessions, filteredCampers.length)}
                {filteredCampers.length !== mergedCampers.length && (
                  <span className="text-stone-400 dark:text-stone-500">
                    {' '}
                    of {mergedCampers.length}
                  </span>
                )}
              </span>
            </div>

            <div className="flex items-center gap-3">
              {/* Quick stats */}
              {!hasActiveFilters && !searchTerm && (
                <div className="hidden items-center gap-4 text-sm text-stone-500 sm:flex dark:text-stone-400">
                  <span>{mergedCampers.length - unassignedCount} assigned</span>
                  <span className="text-stone-300 dark:text-stone-600">|</span>
                  <span>{unassignedCount} unassigned</span>
                </div>
              )}
              {/* CSV export — respects active filters */}
              {filteredCampers.length > 0 && (
                <CsvButton
                  onDownload={() => {
                    const rows = buildCamperRows(filteredCampers, allSessions, {
                      ageOf: (camper) =>
                        getDisplayAgeForYear(camper, currentYear, ageDayOf(camper)),
                    })
                    const csv = buildCsvContent([...CAMPER_CSV_HEADERS], rows)
                    const genderPart = filterSexCsvSegment(filterSex)
                    downloadCsv(csv, `all-campers${genderPart}-${todayIso()}.csv`)
                  }}
                />
              )}
            </div>
          </div>

          {/* Results List */}
          {isLoading || sessionsPending || waitingFor !== null || !isTableVisible ? (
            <LoadingBlock>Loading campers...</LoadingBlock>
          ) : filteredCampers.length === 0 ? (
            <EmptyPanel
              frame={false}
              icon={Search}
              title="No campers found"
              detail="Try adjusting your search or filters"
              action={
                (hasActiveFilters || searchTerm) && (
                  <button onClick={clearAllFilters} className={BUTTON_LOOK.forestText}>
                    Clear all filters
                  </button>
                )
              }
            />
          ) : (
            <div ref={parentRef} className="overflow-auto" style={{ height: '600px' }}>
              <div
                style={{
                  height: `${rowVirtualizer.getTotalSize()}px`,
                  position: 'relative',
                }}
              >
                {rowVirtualizer.getVirtualItems().map((virtualItem) => {
                  const camper = filteredCampers[virtualItem.index]
                  if (!camper) return null

                  const session = allSessions.find((s) => s.cm_id === camper.session_cm_id)
                  const sessionDisplayName = getSessionDisplayName(session, allSessions)
                  const bunk = camper.expand?.assigned_bunk
                  const bunkName = bunk && 'name' in bunk ? bunk.name : null
                  const preferredName = getPreferredName(camper)
                  const genderIdentity = getGenderIdentityDisplay(camper)
                  const gradeLabel = formatGradeName(camper.grade_name, 'long')

                  // Get session URL for bunk link
                  const parentSessionId = session ? getParentSessionId(session, allSessions) : null
                  const parentSession = parentSessionId
                    ? allSessions.find(
                        (s) =>
                          s.cm_id ===
                          (typeof parentSessionId === 'string'
                            ? parseInt(parentSessionId)
                            : parentSessionId)
                      )
                    : session
                  const sessionUrl = parentSession ? sessionNameToUrl(parentSession.name) : ''

                  return (
                    <div
                      key={camper.id}
                      className="group absolute top-0 left-0 w-full"
                      style={{
                        height: `${virtualItem.size}px`,
                        transform: `translateY(${virtualItem.start}px)`,
                      }}
                    >
                      <div className="hover:bg-forest-50/50 dark:hover:bg-forest-950/30 flex h-full items-center gap-4 border-b border-stone-100 px-4 py-3 transition-colors duration-150 sm:px-6 dark:border-stone-800">
                        {/* Name & Details */}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              to={keepSeason(`/camper/${camper.person_cm_id}`, search)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hover:text-forest-700 dark:hover:text-forest-400 truncate text-base font-semibold text-stone-800 transition-colors dark:text-stone-100"
                            >
                              {formatCamperName(camper)}
                            </Link>
                            {preferredName && (
                              <span className="truncate text-sm text-stone-400 dark:text-stone-500">
                                "{preferredName}"
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            <span className="text-sm text-stone-500 dark:text-stone-400">
                              {gradeLabel && `${gradeLabel} · `}
                              {ageText(
                                camper,
                                currentYear,
                                ageDayOf(camper),
                                (age) => `${displayCampMinderAge(age)} yrs`
                              )}
                            </span>
                            {genderIdentity && genderIdentity !== 'Unknown' && (
                              <Chip
                                shape="full-1.5x0.5-xs"
                                tone={genderChipTone(getGenderCategory(genderIdentity))}
                              >
                                {genderIdentity}
                              </Chip>
                            )}
                            <StatusBadge status={camper.attendee_status} />
                          </div>
                        </div>

                        {/* Session Badge(s) */}
                        <div className="hidden flex-shrink-0 items-center gap-1 sm:flex">
                          <Chip
                            as="div"
                            shape="lg-3x1.5-sm-m+border"
                            tone={sessionChipTone(sessionDisplayName)}
                          >
                            {sessionDisplayName}
                          </Chip>
                          {camper.additionalSessions?.map((as) => {
                            const addSessionName =
                              allSessions.find((s) => s.cm_id === as.session_cm_id)?.name ??
                              as.session_name
                            return (
                              <Chip
                                as="div"
                                key={as.session_cm_id}
                                shape="lg-3x1.5-sm-m+border"
                                tone={sessionChipTone(addSessionName)}
                              >
                                {addSessionName}
                              </Chip>
                            )
                          })}
                        </div>

                        {/* Bunk Badge / Unassigned */}
                        <div className="w-28 flex-shrink-0 text-center">
                          {bunkName ? (
                            <ChipLink
                              to={keepSeason(`/summer/session/${sessionUrl}/board`, search)}
                              shape="lg-3x1.5-sm-sb+f+border+duration-150+gap-1.5+hover-shadow-md+transition-all"
                              tone={bunkAreaTone(bunkName)}
                              title="View on bunk board"
                            >
                              <Home className="h-3.5 w-3.5" />
                              {bunkName}
                            </ChipLink>
                          ) : (
                            <span className="text-sm text-stone-400 italic dark:text-stone-500">
                              Unassigned
                            </span>
                          )}
                        </div>

                        {/* CampMinder Link */}
                        <a
                          href={`https://system.campminder.com/ui/person/Record#${camper.person_cm_id}:${currentYear}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`${BUTTON_LOOK.campMinderIcon} flex-shrink-0`}
                          title="Open in CampMinder"
                        >
                          <CampMinderIcon className="h-6 w-6" />
                        </a>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  )
}
