// Capture proof for family `button` (12b, commit A): the graph toolbar toggles (both branches of each
// conditional) and the PDF export button, drawn from the UNMIGRATED code.
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { LazyPdfExportButton } from '../../components/PdfExport/LazyPdfExportButton'
import GraphControls from '../../components/graph/GraphControls'
import GraphFilterButton from '../../components/graph/filter/GraphFilterButton'
import { expectFixture } from './fixture'
import { snip } from './snip'

vi.mock('@react-pdf/renderer', () => ({ pdf: () => ({ toBlob: async () => new Blob([]) }) }))
vi.mock('../../components/PdfExport/BunkPlanReport', () => ({ BunkPlanReport: () => null }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))

function controls(on: boolean) {
  return render(
    <GraphControls
      showLabels={on}
      onToggleLabels={vi.fn()}
      showHelp={on}
      onToggleHelp={vi.fn()}
      isExpanded={on}
      onToggleExpand={vi.fn()}
      onZoomIn={vi.fn()}
      onZoomOut={vi.fn()}
      onFit={vi.fn()}
    />
  )
}

describe('button capture 12b: graph toggles and PDF export', () => {
  it('GraphControls.tsx:62,:78,:121 label, help and expand toggles, off then on', () => {
    const off = controls(false)
    expectFixture(
      'button',
      'graph-controls-off',
      snip([
        screen.getByTitle('Show labels'),
        screen.getByTitle('Toggle help information'),
        screen.getByTitle('Expand graph'),
      ])
    )
    off.unmount()
    controls(true)
    expectFixture(
      'button',
      'graph-controls-on',
      snip([
        screen.getByTitle('Hide labels'),
        screen.getByTitle('Toggle help information'),
        screen.getByTitle('Exit expanded view'),
      ])
    )
  })

  it('GraphFilterButton.tsx:17 idle, active and open', () => {
    const idle = render(<GraphFilterButton count={0} open={false} onToggle={vi.fn()} />)
    const idleHtml = snip([screen.getByRole('button')])
    idle.unmount()
    const active = render(<GraphFilterButton count={2} open={false} onToggle={vi.fn()} />)
    const activeHtml = snip([screen.getByRole('button')])
    active.unmount()
    render(<GraphFilterButton count={0} open onToggle={vi.fn()} />)
    expectFixture(
      'button',
      'graph-filter-button-17',
      [idleHtml, activeHtml, snip([screen.getByRole('button')])].join('\n')
    )
  })

  it('PdfExport/LazyPdfExportButton.tsx:76 export pdf (emeraldSm)', () => {
    render(
      <LazyPdfExportButton
        sessionCmId={1000003}
        sessionName="Session 3"
        year={2026}
        plannerName="Jane Smith"
        statistics={{} as never}
        impossibilityReport={{ by_reason: {}, total_impossible: 0, affected_campers: 0, flat: [] }}
      />
    )
    expectFixture('button', 'lazy-pdf-export-button-76', snip([screen.getByText('Export PDF')]))
  })
})
