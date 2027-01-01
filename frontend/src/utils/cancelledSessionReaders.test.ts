import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A cancelled session and its people are left out everywhere but Manage > Registration. What keeps that true is this
 * list: every file of the screens that reads `camp_sessions` or `attendees` itself either filters with
 * utils/cancelled.ts or is named below, with why. The server's half is tests/unit/api/test_cancelled_session_readers.py
 * and, in Go, pocketbase/main_cancelled_session_readers_test.go.
 *
 * WORK_LEFT is work left: a lane filters the file and takes it off (the test fails when a filtered file is still on
 * it). A file that must go on seeing a cancelled session moves to READS_ON_PURPOSE with the reason.
 */
const WORK_LEFT: Record<string, Record<string, string>> = {
  'lane 2: Manage > Registration': {
    'hooks/useAdminSessions.ts': 'the rows; the mode shows the cancelled ones too',
    'components/admin/season/useCopyFromLastYear.ts': 'the sessions values are copied between',
  },
  'lane 3: Analytics': {
    'hooks/useMetricsSessions.ts': 'the session picker',
    'hooks/useSeasonHasRows.ts': 'does the season have anything to show',
    'hooks/useSeasonIndex.ts': "a picked session's match in another season",
  },
  'lane 4: boards, lists, camper pages': {
    // Summer
    'components/SessionList.tsx': 'the sessions and their counts',
    'components/BunkSocialGraphModal.tsx': "a session's cabins",
    'components/LockGroupPanel.tsx': "a group's campers and their sessions",
    'contexts/LockGroupContext.tsx': 'the session groups are for, and their campers',
    'hooks/session/boardYearSessions.ts': 'the board: its session, tabs and address',
    'hooks/session/useCamperMovement.ts': 'an old camper id on the board',
    'hooks/useCamperCohorts.ts': 'who else is in the session',
    'hooks/useLinkedAgSessions.ts': 'the all-gender session of a board',
    'hooks/useSavedScenarios.ts': "a plan's session",
    'hooks/useScenarioList.ts': "a plan's session",
    'hooks/useScenarioOperations.ts': "a plan's session",
    'hooks/useSessionCamperPersons.ts': 'the campers a request can name',
    'hooks/useSessionList.ts': 'the session picker of Solver Debug and Pre-validate',
    'hooks/useStaffCorrectionCount.ts': 'the sessions a run covers',
    'pages/PostCheckPopout/index.tsx': 'the session picker',
    'pages/ScenarioComparisonPage.tsx': 'who is enrolled, and the groups',
    'utils/pocketbaseDataFetchers.ts': "the board's campers",
    // Requests
    'components/admin/ProcessRequestOptions.tsx': 'the session picker',
    'components/debug/ParseAnalysisTab.tsx': 'the session picker',
    // Campers, a camper's page, the family panel
    'components/AllCampersView.tsx': 'the session picker and the list',
    'components/CamperDetailsPanel.tsx': "a camper's sessions",
    'hooks/camper/fetchCamperJourney.ts': "the sessions of a camper's past years",
    'hooks/camper/useCamperEnrollment.ts': "a camper's sessions",
    'hooks/camper/useScenarioCabins.ts': "a camper's cabin in each plan, by session",
    'hooks/camper/useSiblings.ts': "a sibling's sessions",
    'providers/camperHistoryRead.ts': "a camper's past cabins, by session",
    // Weekends
    'services/lodgingCrud.ts': 'the weekends a cabin conflict may be about',
  },
  'lane 5: Camperships': {
    'hooks/camperships/useAidSessionCatalog.ts': 'the session pickers and Rules',
    'hooks/camperships/useAidSessionNames.ts': "a request's session, by name",
  },
}

const READS_ON_PURPOSE: Record<string, string> = {
  'components/SessionNamesGate.tsx':
    'the names of every session, for Manage > Registration and the Audit Log too',
}

/** A sync job of the same name. */
const NAMES_ONLY: readonly string[] = [
  'components/admin/syncTypes.ts',
  'hooks/camperships/useAidSyncInvalidation.ts',
  'hooks/useAnalyticsSyncRefetch.ts',
  'hooks/useMissingCabins.ts',
  'hooks/useStaleSync.ts',
  'hooks/useSyncSequenceRun.ts',
]

const SRC = resolve(__dirname, '..')
const NOT_THE_APP =
  /\.(test|spec|d)\.|^test\/|^kit\/capture\/|^types\/(api-generated\/|pocketbase-types\.ts$)/

const TABLE =
  /['"`](?:camp_sessions|attendees)['"`]|collections\/(?:camp_sessions|attendees)\b|Collections\.(?:CampSessions|Attendees)\b/
const EXPAND = /\bexpand\s*[:=]\s*['"`]?([\w.,\s]+)/g
const FILTERS = /\b(?:isCancelled|runningOnly|RUNNING_FILTER)\b/

const withoutComments = (source: string) =>
  source.replace(/(^|[\s{(])\/\*[\s\S]*?\*\//g, '$1').replace(/(^|[\s;,{})\]])\/\/.*$/gm, '$1')

/** Whether a file reads one of the two tables, by name or by an expanded relation, and whether it asks. */
function scan(source: string) {
  const code = withoutComments(source)
  const relations = [...code.matchAll(EXPAND)].flatMap((m) => m[1]!.trim().split(/[.,\s]+/))
  return {
    reads: TABLE.test(code) || relations.includes('session') || relations.includes('attendee'),
    filters: FILTERS.test(code),
  }
}

const scanned = new Map(
  readdirSync(SRC, { recursive: true, encoding: 'utf-8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => /\.tsx?$/.test(file) && !NOT_THE_APP.test(file))
    .map((file) => [file, scan(readFileSync(join(SRC, file), 'utf-8'))] as const)
)
const left = Object.values(WORK_LEFT).flatMap((files) => Object.keys(files))
const listed = [...left, ...Object.keys(READS_ON_PURPOSE), ...NAMES_ONLY]

describe('the files that read sessions or sign-ups', () => {
  it('leave a cancelled session out, or say on the list why not', () => {
    expect(scanned.size).toBeGreaterThan(500)
    const loose = [...scanned].filter(
      ([file, s]) => s.reads && !s.filters && !listed.includes(file)
    )
    expect(
      loose.map(([file]) => file),
      'filter with utils/cancelled.ts, or add the file to READS_ON_PURPOSE with the reason'
    ).toEqual([])
  })

  it('are on the list only while that is still true, and once', () => {
    expect(
      listed.filter((file) => !scanned.get(file)?.reads),
      'these no longer read either table, or moved: take them off'
    ).toEqual([])
    expect(
      left.filter((file) => scanned.get(file)?.filters),
      'these filter now: take them off their lane'
    ).toEqual([])
    expect(listed.length).toBe(new Set(listed).size)
  })
})

describe('the scan', () => {
  it.each([
    "pb.collection('camp_sessions').getFullList()",
    "pb.collection<\n  AttendeesResponse\n>('attendees')",
    'pb.collection(Collections.Attendees)',
    'fetch(`/api/collections/camp_sessions/records?filter=${f}`)',
    "pb.collection('bunk_plans').getFullList({ expand: 'bunk,session' })",
    "pb.collection('locked_group_members').getFullList({ expand: 'attendee.person' })",
    'fetch(`/api/collections/bunk_plans/records?expand=session`)',
  ])('sees a read: %s', (source) => {
    expect(scan(source)).toEqual({ reads: true, filters: false })
  })

  it.each([
    "// reads 'camp_sessions'\nconst a = 1",
    "/** The 'attendees' of a session. */",
    "pb.collection('bunk_plans').getFullList({ expand: 'bunk,person' })",
    'const expand = row.expand?.session',
    'interface Row { expand?: { session?: Session } }',
  ])('passes over: %s', (source) => {
    expect(scan(source).reads).toBe(false)
  })

  it('sees a filter', () => {
    const source = "pb.collection('camp_sessions').getFullList({ filter: RUNNING_FILTER })"
    expect(scan(source)).toEqual({ reads: true, filters: true })
  })
})
