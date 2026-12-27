/**
 * Call-site checklist for the page-tabs and switch families (C1): every file named here draws its tabs
 * and switches from the kit, and no longer carries the literal it drew them with. Source-level: what
 * matters is the import and the absence of the old class string, not a render.
 */
import { describe, expect, it } from 'vitest'

const SOURCES = import.meta.glob<string>(['../../**/*.{ts,tsx}', '!../../**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

type KitName =
  'PageTab' | 'SwitchButton' | 'Segmented' | 'PAGE_TAB_BAR' | 'SWITCH_WELL' | 'KIT_TABBAR'

interface CallSite {
  /** Path under frontend/src. */
  file: string
  uses: KitName[]
  /** Literals the call site drew its looks with before the move. */
  gone: string[]
}

const CALL_SITES: CallSite[] = [
  // Summer
  {
    file: 'components/session/SessionTabs.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR', 'KIT_TABBAR'],
    gone: ['shadow-lodge-sm', 'border-border/50'],
  },
  {
    file: 'components/debug/DebugTabs.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['border-forest-500', 'border-border/70'],
  },
  {
    file: 'components/pipeline-debug/panels/IntentTabs.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['border-blue-500', 'border-border flex'],
  },
  {
    file: 'components/pipeline-debug/NewTraceModal.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['border-amber-500', 'border-bark-200 dark:border-bark-700 flex border-b'],
  },
  {
    file: 'pages/ScenarioComparisonPage.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR', 'Segmented'],
    gone: [
      'bg-white/10 p-1',
      'on-band-well',
      'on-band-icon',
      "'bg-muted/50 text-muted-foreground hover:bg-muted'",
    ],
  },
  {
    file: 'components/session/AreaFilterBar.tsx',
    uses: ['Segmented'],
    gone: ['shadow-lodge-sm', 'bg-muted/50 dark:bg-muted/30'],
  },
  {
    file: 'components/graph/GenderTabBar.tsx',
    uses: ['Segmented'],
    gone: ['bg-primary text-primary-foreground', 'rounded-xl border p-0.5'],
  },
  {
    file: 'components/debug/ParseAnalysisDetail.tsx',
    uses: ['Segmented'],
    gone: ['shadow-sm dark:bg-amber-900/60', 'inline-flex rounded-lg p-0.5'],
  },
  {
    file: 'components/SolverDebugImpossibilityModal.tsx',
    uses: ['Segmented'],
    gone: ['border-stone-900 bg-stone-900'],
  },
  {
    file: 'components/RequestReviewPanel.tsx',
    uses: ['SwitchButton'],
    gone: ['bg-forest-100 dark:bg-forest-900/50 text-forest-800'],
  },
  // Family Camp
  {
    file: 'pages/WeekendRosterPage.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR', 'KIT_TABBAR'],
    gone: ['hover:bg-forest-50/50', 'border-border/50 border-b py-2'],
  },
  {
    file: 'components/admin/lodging/WeekendSetupPage.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['TAB_PILL_ACTIVE', 'TAB_NAV'],
  },
  {
    file: 'components/admin/lodging/JotformPanel.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['TAB_PILL_ACTIVE', 'TAB_NAV'],
  },
  {
    file: 'components/weekend/HouseholdRosterTable.tsx',
    uses: ['SwitchButton', 'SWITCH_WELL'],
    gone: ['shadow-lodge-sm', 'bg-muted/50 dark:bg-muted/30'],
  },
  {
    file: 'components/weekend/HouseholdYearMembersModal.tsx',
    uses: ['Segmented'],
    gone: ['shadow-lodge-sm', 'bg-muted/50 dark:bg-muted/30'],
  },
  {
    file: 'components/weekend/FloatingUnplacedBadge.tsx',
    uses: ['Segmented'],
    gone: ['shadow-lodge-sm', 'bg-muted ml-auto'],
  },
  {
    file: 'components/weekend/AssignFamilyModal.tsx',
    uses: ['Segmented'],
    gone: ['shadow-lodge-sm', 'disabled:hover:bg-transparent'],
  },
  // Analytics
  {
    file: 'components/metrics/MetricsTypeTabs.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR', 'KIT_TABBAR'],
    gone: ['hover:bg-forest-50/50', 'border-border/50 border-b py-2'],
  },
  {
    file: 'components/metrics/MetricsSubNav.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['shadow-lodge-sm', 'bg-muted/50 dark:bg-muted/30'],
  },
  {
    file: 'pages/metrics/trends/VelocityPage.tsx',
    uses: ['SwitchButton', 'SWITCH_WELL'],
    gone: ["'bg-primary text-primary-foreground'", 'border-border flex overflow-hidden'],
  },
  // admin/Manage and shared chrome
  {
    file: 'components/ManageLayout.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['bg-muted/50 dark:bg-muted flex w-full', 'shadow-sm'],
  },
  {
    file: 'components/Users.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['TAB_BASE', 'TAB_ON', 'TAB_OFF'],
  },
  {
    file: 'components/admin/geo/GeoManagementPage.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['border-forest-500 border-b-2', 'border-border flex items-center gap-1 border-b px-4'],
  },
  {
    file: 'components/admin/SummerSetupPage.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['whitespace-nowrap transition-colors', 'tint-strip', 'tint-side'],
  },
  {
    file: 'components/admin/SyncTab.tsx',
    uses: ['Segmented'],
    gone: ['bg-background flex rounded-lg p-0.5', "'bg-primary text-primary-foreground'"],
  },
  {
    file: 'components/admin/audit/AuditLogTab.tsx',
    uses: ['Segmented'],
    gone: ['GROUP_BUTTON_ON', 'GROUP_BUTTON_OFF'],
  },
  {
    file: 'components/admin/geo/CanonicalReferenceList.tsx',
    uses: ['Segmented'],
    gone: ['rounded-l-md px-2 py-1', 'rounded-r-md px-2 py-1'],
  },
  {
    file: 'components/admin/users/UsersTable.tsx',
    uses: ['Segmented'],
    gone: ['rounded-lg px-2.5 py-1 text-[13px]', 'bg-muted/50 border-border/50 flex gap-1'],
  },
  {
    file: 'components/FeedbackModal.tsx',
    uses: ['Segmented'],
    gone: ['rounded-xl px-3 py-2 text-sm font-medium transition-colors', 'grid grid-cols-2 gap-2'],
  },
  // Camperships
  {
    file: 'components/camperships/shell/AidTabNav.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['TAB_PILL_ACTIVE', 'TAB_PILL_IDLE'],
  },
  {
    file: 'components/camperships/household/HouseholdTabs.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['const TAB_ON', 'const TAB_OFF', 'const TAB_CARET', 'const SMALL_PILL'],
  },
  {
    file: 'components/camperships/household/ReceiptVersions.tsx',
    uses: ['Segmented'],
    gone: ['HH_SEG_BUTTON', 'HH_SEG_ON', 'HH_SEG_OFF', 'HH_SEG_NAME'],
  },
  {
    file: 'components/camperships/season/rules/ChapterBar.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR'],
    gone: ['const CHIP_ON', 'const CHIP_IDLE', 'const GROUP_LABEL', 'const STRIP'],
  },
]
function importsFromKit(source: string, name: string): boolean {
  const imports = source.match(/import\s+(?:type\s+)?\{[^}]*\}\s+from\s+'[^']*kit\/[^']*'/g) ?? []
  return imports.some((line) => new RegExp(`\\b${name}\\b`).test(line))
}

describe('page tabs and switches draw from the kit', () => {
  it.each(CALL_SITES)('$file draws its tabs and switches from the kit', ({ file, uses, gone }) => {
    const source = SOURCES[`../../${file}`]
    expect(source, `${file} exists`).toBeDefined()
    for (const name of uses)
      expect(importsFromKit(source!, name), `${file} imports ${name}`).toBe(true)
    for (const literal of gone)
      expect(source, `${file} still holds ${literal}`).not.toContain(literal)
  })
})

/** C2, 2026-12-22: these rows drew their own near-copy of the standard tab, or an underline; now they draw `pill`. */
const STANDARD_TAB_ROWS = [
  'components/session/SessionTabs.tsx',
  'pages/WeekendRosterPage.tsx',
  'components/metrics/MetricsTypeTabs.tsx',
  'components/ManageLayout.tsx',
  'components/admin/lodging/WeekendSetupPage.tsx',
  'components/admin/SummerSetupPage.tsx',
  'components/camperships/shell/AidTabNav.tsx',
  'components/debug/DebugTabs.tsx',
  'components/pipeline-debug/NewTraceModal.tsx',
]

describe('the standard tab', () => {
  it.each(STANDARD_TAB_ROWS)('%s draws its tabs with the pill look', (file) => {
    const source = SOURCES[`../../${file}`] ?? ''
    const looks = [...source.matchAll(/<PageTab\b[^>]*?\blook="([^"]+)"/g)].map((m) => m[1])
    expect(looks).toEqual(['pill'])
  })

  it("draws one request's own tabs small, because they sit under the page's tab row", () => {
    const source = SOURCES['../../components/pipeline-debug/panels/IntentTabs.tsx'] ?? ''
    const looks = [...source.matchAll(/<PageTab\b[^>]*?\blook="([^"]+)"/g)].map((m) => m[1])
    expect(looks).toEqual(['sub'])
    expect(source).toContain("PAGE_TAB_BAR['sub-well']")
  })
})

/** Owner, 2026-12-22: "green, then small green on grey". A row under another row of tabs is the smaller one. */
const SECOND_ROWS = [
  'components/metrics/MetricsSubNav.tsx',
  'components/admin/geo/GeoManagementPage.tsx',
  'components/admin/lodging/JotformPanel.tsx',
]

describe('the second row of tabs', () => {
  it.each(SECOND_ROWS)('%s draws its tabs small, in the grey well', (file) => {
    const source = SOURCES[`../../${file}`] ?? ''
    const looks = [...source.matchAll(/<PageTab\b[^>]*?\blook="([^"]+)"/g)].map((m) => m[1])
    expect(looks).toEqual(['sub'])
    expect(source).toContain("PAGE_TAB_BAR['sub-well']")
  })
})

/** Owner, 2026-12-23: "A switch that picks one thing is the 26px grey strip with the green pick" (#3800). */
const PICK_ONE = [
  'components/session/AreaFilterBar.tsx',
  'components/graph/GenderTabBar.tsx',
  'pages/ScenarioComparisonPage.tsx',
  'components/SolverDebugImpossibilityModal.tsx',
  'components/debug/ParseAnalysisDetail.tsx',
  'components/weekend/HouseholdYearMembersModal.tsx',
  'components/weekend/FloatingUnplacedBadge.tsx',
  'components/weekend/AssignFamilyModal.tsx',
  'components/admin/SyncTab.tsx',
  'components/admin/audit/AuditLogTab.tsx',
  'components/admin/geo/CanonicalReferenceList.tsx',
  'components/admin/users/UsersTable.tsx',
  'components/FeedbackModal.tsx',
  'components/camperships/household/ReceiptVersions.tsx',
]

describe('a switch that picks one thing', () => {
  it.each(PICK_ONE)('%s draws the one strip', (file) => {
    const source = SOURCES[`../../${file}`] ?? ''
    expect(source).toMatch(/<Segmented\b/)
    expect(source).not.toMatch(/\bSwitchButton\b|\bSWITCH_WELL\b/)
  })

  it('leaves SwitchButton to the filters where several can be ticked, and to Velocity', () => {
    const drawn = Object.entries(SOURCES).flatMap(([path, source]) =>
      path.startsWith('../../components/') || path.startsWith('../../pages/')
        ? [...source.matchAll(/<SwitchButton\b[\s\S]*?\blook=("[^"]*"|\{[^}]*\})/g)].map(
            (m) => `${path.replace('../../', '')} ${(m[1] ?? '').replaceAll('"', '')}`
          )
        : []
    )
    expect([...new Set(drawn)].sort()).toEqual([
      'components/RequestReviewPanel.tsx check',
      'components/RequestReviewPanel.tsx check-caps',
      'components/weekend/HouseholdRosterTable.tsx well-icon',
      'pages/metrics/trends/VelocityPage.tsx joined',
    ])
  })
})
