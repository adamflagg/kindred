// Kit capture 12c (date): the summer debug tools' date text (prompt editor stamp, pipeline run list)
// in two time zones (commit A). Mocks follow cards.debug.capture.test.tsx.
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { PromptEditorTab } from '../../components/debug/PromptEditorTab'
import { PipelineRunSelector } from '../../components/pipeline-debug/PipelineRunSelector'
import type { PipelineRun } from '../../components/pipeline-debug/types'
import { aidOptions } from '../../test/aidPicker'
import { useZone, ZONES } from './dateZones'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useParseAnalysis', () => ({
  usePromptsList: () => ({
    data: {
      prompts: [
        { name: 'bunk_parse', filename: 'bunk_parse.txt', modified_at: '2026-07-04T23:30:00Z' },
      ],
    },
    isLoading: false,
    error: null,
  }),
  usePrompt: () => ({
    data: {
      name: 'bunk_parse',
      content: 'Parse the request.',
      modified_at: '2026-07-04T07:00:00Z',
    },
    isLoading: false,
    error: null,
  }),
  useUpdatePrompt: () => ({ isPending: false, isError: false, error: null, mutateAsync: vi.fn() }),
}))
vi.mock('../../hooks/useTheme', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }))

const run = (id: string, created: string): PipelineRun => ({
  id,
  run_id: id,
  year: 2026,
  session: 'all',
  source_fields: ['bunk_with'],
  limit_param: 0,
  force: false,
  trace_count: 42,
  status_breakdown: { resolved: 30, pending: 8, declined: 4, skipped: 0 },
  pinned: false,
  created,
})

describe.each(ZONES)('debug tool dates in %s', (zone, tag) => {
  useZone(zone)

  it('PromptEditorTab modified stamp', () => {
    const { container } = render(<PromptEditorTab />)
    const stamp = Array.from(container.querySelectorAll('span.text-muted-foreground')).find((s) =>
      s.querySelector('svg.lucide-clock')
    )
    if (!stamp) throw new Error('modified stamp not found')
    expectFixture('date', `prompt-editor-tab-357-${tag}`, normalisedOuterHtml(stamp))
  })

  it('PipelineRunSelector option labels', async () => {
    render(
      <PipelineRunSelector
        runs={[
          run('run-a', '2026-07-04T07:00:00Z'),
          run('run-b', '2026-07-04T23:30:00Z'),
          run('run-c', '2026-12-31T08:15:00Z'),
        ]}
        selectedRunId="run-a"
        onSelectRun={() => {}}
        onTogglePin={() => {}}
        isPinning={false}
      />
    )
    expectFixture(
      'date',
      `pipeline-run-selector-72-${tag}`,
      (await aidOptions('Pipeline run')).join('\n')
    )
  })
})
