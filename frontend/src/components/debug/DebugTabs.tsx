import { PageTab, PAGE_TAB_BAR } from '../../kit/PageTab'

const TABS = [
  { to: '/summer/debug/parse-analysis', label: 'Parse Analysis' },
  { to: '/summer/debug/prompt-editor', label: 'Prompt Editor' },
  { to: '/summer/debug/pipeline', label: 'Pipeline' },
  { to: '/summer/debug/solver', label: 'Solver Stats' },
] as const

export function DebugTabs() {
  return (
    <div className={PAGE_TAB_BAR['underline-forest-rule']} data-tour="debug-tabs">
      <nav className={PAGE_TAB_BAR['underline-forest']} aria-label="Debug tools">
        {TABS.map((tab) => (
          <PageTab key={tab.to} look="underline-forest" to={tab.to} active="route">
            {tab.label}
          </PageTab>
        ))}
      </nav>
    </div>
  )
}
