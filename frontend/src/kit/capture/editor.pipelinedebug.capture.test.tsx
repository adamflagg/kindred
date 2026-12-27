// Kit capture 09c (editor): the solver-debug fields. Harness follows SweepPanel.test.tsx.
// The VelocityPage / CancellationVelocityPage zoom captions are captured by plan 06, not here
// (<ToolbarText variant="controlLabelXs">). PipelineBatchList's filters and NewTraceModal's run controls are named by
// the final ToolbarLabel, which Toolbar.test.tsx pins.
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { SweepPanel } from '../../pages/summer/SolverDebugPage/SweepPanel'
import { expectFixture } from './fixture'
import { captionSites } from './captionSites'

describe('editor capture: solver debug', () => {
  it('SweepPanel.default', () => {
    render(
      <SweepPanel
        sessions={[
          { id: '1', cm_id: 1, name: 'Session 1', year: 2026 },
          { id: '2', cm_id: 2, name: 'Session 2', year: 2026 },
        ]}
        scenarios={[{ id: 's1', name: 'what-if-strict-grades', session_id: 2 }]}
        onRunSweep={vi.fn()}
        onCancelSweep={vi.fn()}
        inFlightSweep={null}
      />
    )
    expectFixture('editor', 'sweep-panel-default', captionSites(document.body))
  })
})
