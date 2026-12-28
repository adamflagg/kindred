import { useLocation } from 'react-router'

import { PageTab, PAGE_TAB_BAR } from '../../kit/PageTab'
import { keepSeason } from '../../utils/programUrls'

const TABS = [
  { to: '/summer/debug/parse-analysis', label: 'Parse Analysis' },
  { to: '/summer/debug/prompt-editor', label: 'Prompt Editor' },
  { to: '/summer/debug/pipeline', label: 'Pipeline' },
  { to: '/summer/debug/solver', label: 'Solver Stats' },
] as const

export function DebugTabs() {
  const { search } = useLocation()
  return (
    <div className="mb-5" data-tour="debug-tabs">
      <nav className={PAGE_TAB_BAR['rule-row']} aria-label="Debug tools">
        {TABS.map((tab) => (
          <PageTab key={tab.to} look="pill" to={keepSeason(tab.to, search)} active="route">
            {tab.label}
          </PageTab>
        ))}
      </nav>
    </div>
  )
}
