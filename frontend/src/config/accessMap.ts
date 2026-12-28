/**
 * Who can open what: the pages behind every row of Users › Permissions. What everybody who signs in has, what each
 * permission opens, and what only admins have. A permission's own words and links stay in bunking/rbac/permissions.py.
 *
 * `pages` are App.tsx's addresses (a Camperships section by its tabs), and are not shown: accessMap.test.ts holds them
 * against the app, so a page that is added or gated another way fails there until its row says so. The words say what
 * the screens do.
 */
import { Permission, type PermissionValue } from '../constants/permissions'
import { LINEAGE_ROUTE } from './lineageRoute'
import { SUMMER_SETUP_PATH } from './summerSetup'
import { WEEKEND_SETUP_PATH } from './weekendSetup'

export interface AccessRow {
  readonly key: string
  readonly name: string
  /** Under the name, small. */
  readonly note?: string
  readonly does: string
  /** "Find it in". */
  readonly screens: ReadonlyArray<{ readonly name: string; readonly path: string }>
  readonly pages: readonly string[]
}

const LOOK_ONLY = 'look, not change'

export const EVERYBODY_ROWS: readonly AccessRow[] = [
  {
    key: 'summer',
    name: 'Summer',
    note: LOOK_ONLY,
    does: 'See every session: the board, its campers and the friend graph, and who asked for whom. Without the notes families and staff wrote.',
    screens: [{ name: 'Sessions', path: '/summer/sessions' }],
    pages: [
      '/summer/sessions',
      '/summer/session/:sessionId/*',
      '/summer/session/:sessionId/compare',
    ],
  },
  {
    key: 'weekend',
    name: 'Weekend',
    note: LOOK_ONLY,
    does: 'See every weekend: housing, roster, groups and map, with names, ages and need marks. Without the notes and the medical answers.',
    screens: [{ name: 'Weekends', path: '/weekend/sessions' }],
    pages: ['/weekend/sessions', '/weekend/:sessionRef/:view?'],
  },
  {
    key: 'campers',
    name: 'Campers',
    does: 'See every camper: birthday, gender and pronouns, school, town, congregation, brothers and sisters, past summers. Download the list.',
    screens: [{ name: 'Campers', path: '/campers' }],
    pages: ['/campers', '/camper/:camperId', '/camper/:camperId/popout'],
  },
  {
    key: 'analytics',
    name: 'Analytics',
    // useBunkStaff reads the staff table, which only admins may.
    does: "See every page except Staff Analysis, the names behind a number included. Download the tables. The counselors' names on Bunk Analysis show for admins only.",
    screens: [
      { name: 'Today', path: '/analytics/today' },
      { name: 'Registration', path: '/analytics/registration' },
      { name: 'Retention', path: '/analytics/retention' },
      { name: 'Trends', path: '/analytics/trends' },
    ],
    pages: [
      '/analytics/today',
      '/analytics/registration/overview',
      '/analytics/registration/geo',
      '/analytics/registration/waitlist',
      '/analytics/registration/availability',
      '/analytics/registration/forecast',
      '/analytics/registration/cancellations',
      '/analytics/registration/day1',
      '/analytics/retention',
      '/analytics/retention/flow',
      '/analytics/retention/bunks',
      '/analytics/trends',
      '/analytics/trends/velocity',
      '/analytics/trends/cancellations',
    ],
  },
  {
    key: 'users',
    name: 'Users, Roles and Permissions',
    note: LOOK_ONLY,
    does: 'See who can sign in, their email and which roles they hold. And your own account.',
    screens: [
      { name: 'Users', path: '/users' },
      { name: 'My Account', path: '/user' },
    ],
    pages: ['/users', '/user'],
  },
]

/** `needs`: it is no use alone, and takes one of these beside it. */
export const PERMISSION_PAGES: Record<
  PermissionValue,
  { readonly needs: readonly PermissionValue[]; readonly pages: readonly string[] }
> = {
  [Permission.BUNKING_MANAGE]: {
    needs: [],
    pages: [`${WEEKEND_SETUP_PATH}/:section`, '/session/:sessionId/post-check'],
  },
  [Permission.FINANCIAL_AID_VIEW]: {
    needs: [],
    pages: [
      '/aid',
      '/aid/today',
      '/aid/requests',
      '/aid/requests/intake',
      '/aid/households/:householdCmId',
      '/aid/money/ledger',
      '/aid/money/to-place',
      '/aid/money/grants',
      '/aid/money/funders',
      '/aid/season/rounds-budget',
      '/aid/season/rules',
      '/aid/season/history',
      '/aid/reports/statistics',
      '/aid/reports/year-over-year',
      '/aid/reports/development',
      '/aid/reports/zip-codes',
    ],
  },
  [Permission.FINANCIAL_AID_SUMMARY]: {
    needs: [],
    pages: ['/aid', '/aid/today', '/aid/reports/development', '/aid/reports/zip-codes'],
  },
  [Permission.FINANCIAL_AID_CASEWORK]: { needs: [Permission.FINANCIAL_AID_VIEW], pages: [] },
  [Permission.FINANCIAL_AID_GRANTORS]: {
    // Funders opens with this alone, but no menu leads there.
    needs: [Permission.FINANCIAL_AID_VIEW, Permission.FINANCIAL_AID_SUMMARY],
    pages: ['/aid/money/funders'],
  },
  [Permission.FINANCIAL_AID_RULES]: {
    needs: [Permission.FINANCIAL_AID_VIEW],
    pages: ['/aid/season/scenarios'],
  },
  [Permission.METRICS_FINANCIAL]: { needs: [], pages: [] },
  [Permission.METRICS_GEO]: { needs: [], pages: ['/manage/geo/*'] },
  [Permission.STAFF_HIRING]: { needs: [], pages: ['/analytics/retention/staff'] },
  [Permission.REGISTRATION_MANAGE]: {
    needs: [],
    pages: ['/manage/registration', LINEAGE_ROUTE],
  },
  [Permission.SHEETS_EXPORT]: { needs: [], pages: ['/manage/sheets'] },
  [Permission.USERS_MANAGE]: { needs: [], pages: [] },
}

export const ADMIN_ROWS: readonly AccessRow[] = [
  {
    key: 'roles',
    name: 'Edit roles and permissions',
    does: "Make, change and delete roles, rename and reword permissions, change an admin's roles, and give or remove a role that includes assigning roles.",
    screens: [{ name: 'Users › Roles', path: '/users?tab=roles' }],
    pages: [],
  },
  {
    key: 'view-as',
    name: 'View as',
    does: 'See Kindred as somebody with another role, or with any mix of permissions, sees it. In the menu under your name.',
    screens: [],
    pages: [],
  },
  {
    key: 'audit',
    name: 'Audit log',
    does: 'See who signed in, who used View as, and who changed roles, settings or anything behind the app.',
    screens: [{ name: 'Manage › Audit Log', path: '/manage/audit' }],
    pages: ['/manage/audit'],
  },
  {
    key: 'syncs',
    name: 'Syncs',
    does: 'Start, stop and check every sync job. The Refresh and Upload buttons in the top bar are not part of this: they come with bunking and housing.',
    screens: [{ name: 'Manage › Sync', path: '/manage/sync' }],
    pages: ['/manage/sync'],
  },
  {
    key: 'summer-setup',
    name: 'Summer setup',
    does: 'Change how the bunk optimizer and request reading work.',
    screens: [{ name: 'Summer › Setup', path: SUMMER_SETUP_PATH }],
    pages: [`${SUMMER_SETUP_PATH}/:tab`],
  },
  {
    key: 'summer-debug',
    name: 'Summer debug',
    does: "Follow how each request was read, edit the AI instructions, and test and compare the optimizer's runs. Also the Parsed Bunk Requests box on a camper's page.",
    screens: [{ name: 'Summer › Debug', path: '/summer/debug' }],
    pages: [
      '/summer/debug/pipeline',
      '/summer/debug/pipeline/:traceId',
      '/summer/debug/parse-analysis',
      '/summer/debug/prompt-editor',
      '/summer/debug/solver',
    ],
  },
]
