import { Sparkles } from 'lucide-react'

import { PageTitle, TitleTrees } from '../../kit/PageTitle'

import { ParseAnalysisTab } from '../../components/debug'
import { DebugTabs } from '../../components/debug/DebugTabs'

export default function ParseAnalysisPage() {
  return (
    <div className="relative space-y-6">
      <TitleTrees />

      <PageTitle
        variant="debug"
        raised
        tour="debug-header"
        icon={Sparkles}
        title="Parse Analysis"
        subtitle="Analyze Phase 1 intent parsing for bunk requests"
      />

      <DebugTabs />
      <ParseAnalysisTab />
    </div>
  )
}
