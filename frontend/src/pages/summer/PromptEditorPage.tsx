import { FileCode } from 'lucide-react'

import { PageTitle, TitleTrees } from '../../kit/PageTitle'

import { PromptEditorTab } from '../../components/debug'
import { DebugTabs } from '../../components/debug/DebugTabs'

export default function PromptEditorPage() {
  return (
    <div className="relative space-y-6">
      <TitleTrees />

      <PageTitle
        variant="debug"
        raised
        tour="debug-header"
        icon={FileCode}
        title="Prompt Editor"
        subtitle="Edit AI prompts"
      />

      <DebugTabs />
      <PromptEditorTab />
    </div>
  )
}
