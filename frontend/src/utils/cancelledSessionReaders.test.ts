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
 * it). A file that must go on seeing a cancelled session moves to READS_ON_PURPOSE with the reason, and one that is
 * only handed sessions already asked about to ASKED_FIRST.
 */
const WORK_LEFT: Record<string, Record<string, string>> = {
  'lane 3: Analytics': {
    'hooks/useMetricsSessions.ts': 'the session picker',
    'hooks/useSeasonHasRows.ts': 'does the season have anything to show',
  },
  'lane 5: Camperships': {
    'hooks/camperships/useAidSessionCatalog.ts': 'the session pickers and Rules',
    'hooks/camperships/useAidSessionNames.ts': "a request's session, by name",
  },
}

const READS_ON_PURPOSE: Record<string, string> = {
  'hooks/camper/fetchCamperJourney.ts':
    'names the main session of an all-gender one already let through; the two carry the same mark',
  'hooks/useSeasonIndex.ts':
    'a part that ran is matched through its cancelled main session; sessionForSeason.ts opens none',
  'components/SessionNamesGate.tsx':
    'the names of every session, for Manage > Registration and the Audit Log too',
}

/**
 * These read one session's rows after something else found the session, and that does not find a cancelled one. A new
 * way into one of them has to ask first too.
 */
const ASKED_FIRST: Record<string, string> = {
  // hooks/session/boardYearSessions.ts finds the board's session and its all-gender one
  'components/LockGroupPanel.tsx': "the friend groups of the board's session",
  'hooks/session/useCamperMovement.ts': 'an old camper id, on the board',
  'pages/ScenarioComparisonPage.tsx': 'the plans, sign-ups and groups of the session it opened',
  'utils/pocketbaseDataFetchers.ts': 'the sign-ups of the sessions it is given',
  // the plan was picked from hooks/useSavedScenarios.ts
  'hooks/useScenarioOperations.ts': 'the plan that was renamed',
}

/** A sync job of the same name, or the table's name in an Audit Log line. */
const NAMES_ONLY: readonly string[] = [
  'components/admin/audit/auditSentences.ts',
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
const listed = [
  ...left,
  ...Object.keys(READS_ON_PURPOSE),
  ...Object.keys(ASKED_FIRST),
  ...NAMES_ONLY,
]

describe('the files that read sessions or sign-ups', () => {
  it('leave a cancelled session out, or say on the list why not', () => {
    expect(scanned.size).toBeGreaterThan(500)
    const loose = [...scanned].filter(
      ([file, s]) => s.reads && !s.filters && !listed.includes(file)
    )
    expect(
      loose.map(([file]) => file),
      'filter with utils/cancelled.ts, or add the file to READS_ON_PURPOSE or ASKED_FIRST with the reason'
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

/**
 * A request holds the CampMinder id of its session and no relation, so no filter above can ask for the mark. One
 * camper's requests over the whole season go through the first of these; the others name the session.
 */
const ONE_CAMPERS_REQUESTS: readonly string[] = [
  'hooks/camper/fetchCamperRequests.ts',
  'hooks/useCohortRequestRelations.ts',
  'services/sessionUploadChanges.ts',
  'utils/requestRepeats.ts',
]

/** In a filter: `requester_id = ${id}`, `requester_id = {:id}`, or the column handed to a helper that writes it. */
const ASKS_FOR_A_CAMPER = /\brequester_id\s*=\s*(?:\$\{|\{:)|\(\s*['"`]requester_id['"`]/

describe("the files that read one camper's requests", () => {
  it('go through fetchCamperRequests, or name the session', () => {
    const readers = [...scanned.keys()].filter((file) =>
      ASKS_FOR_A_CAMPER.test(withoutComments(readFileSync(join(SRC, file), 'utf-8')))
    )
    expect(readers.toSorted()).toEqual(ONE_CAMPERS_REQUESTS)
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
