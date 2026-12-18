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

type KitName = 'PageTab' | 'SwitchButton' | 'PAGE_TAB_BAR' | 'SWITCH_WELL' | 'KIT_TABBAR'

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
    uses: ['PageTab', 'PAGE_TAB_BAR', 'SwitchButton'],
    gone: ['bg-white/10 p-1', "'bg-muted/50 text-muted-foreground hover:bg-muted'"],
  },
  {
    file: 'components/session/AreaFilterBar.tsx',
    uses: ['SwitchButton', 'SWITCH_WELL'],
    gone: ['shadow-lodge-sm', 'bg-muted/50 dark:bg-muted/30'],
  },
  {
    file: 'components/graph/GenderTabBar.tsx',
    uses: ['SwitchButton', 'SWITCH_WELL'],
    gone: ['bg-primary text-primary-foreground', 'rounded-xl border p-0.5'],
  },
  {
    file: 'components/debug/ParseAnalysisDetail.tsx',
    uses: ['SwitchButton', 'SWITCH_WELL'],
    gone: ['shadow-sm dark:bg-amber-900/60', 'inline-flex rounded-lg p-0.5'],
  },
  {
    file: 'components/SolverDebugImpossibilityModal.tsx',
    uses: ['SwitchButton'],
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
    file: 'components/admin/lodging/LodgingSettingsTab.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR', 'KIT_TABBAR'],
    gone: ['TAB_PILL_ACTIVE', 'TAB_NAV'],
  },
  {
    file: 'components/admin/lodging/JotformPanel.tsx',
    uses: ['PageTab', 'PAGE_TAB_BAR', 'KIT_TABBAR'],
    gone: ['TAB_PILL_ACTIVE', 'TAB_NAV'],
  },
  {
    file: 'components/weekend/HouseholdRosterTable.tsx',
    uses: ['SwitchButton', 'SWITCH_WELL'],
    gone: ['shadow-lodge-sm', 'bg-muted/50 dark:bg-muted/30'],
  },
  {
    file: 'components/weekend/HouseholdYearMembersModal.tsx',
    uses: ['SwitchButton', 'SWITCH_WELL'],
    gone: ['shadow-lodge-sm', 'bg-muted/50 dark:bg-muted/30'],
  },
  {
    file: 'components/weekend/FloatingUnplacedBadge.tsx',
    uses: ['SwitchButton', 'SWITCH_WELL'],
    gone: ['shadow-lodge-sm', 'bg-muted ml-auto'],
  },
  {
    file: 'components/weekend/AssignFamilyModal.tsx',
    uses: ['SwitchButton'],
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
