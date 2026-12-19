// Kit capture 12d2, commit A (graph): the button faces the graph controls draw with raw classes today, pinned on
// the UNMIGRATED code. Fictional props throughout.
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import GraphControls from '../../components/graph/GraphControls'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const props = {
  showLabels: true,
  onToggleLabels: vi.fn(),
  showHelp: false,
  onToggleHelp: vi.fn(),
  isExpanded: false,
  onToggleExpand: vi.fn(),
  onZoomIn: vi.fn(),
  onZoomOut: vi.fn(),
  onFit: vi.fn(),
  onDownload: vi.fn(),
}

describe('button faces, graph (12d2, unmigrated)', () => {
  it('graph-controls:97 renders as captured', () => {
    render(<GraphControls {...props} />)
    expectFixture('button', 'graph-controls-97', normalisedOuterHtml(screen.getByTitle('Zoom out')))
  })

  it('graph-controls:104 renders as captured', () => {
    render(<GraphControls {...props} />)
    expectFixture(
      'button',
      'graph-controls-104',
      normalisedOuterHtml(screen.getByTitle('Fit to screen'))
    )
  })

  it('graph-controls:111 renders as captured', () => {
    render(<GraphControls {...props} />)
    expectFixture('button', 'graph-controls-111', normalisedOuterHtml(screen.getByTitle('Zoom in')))
  })

  it('graph-controls:162 renders as captured', () => {
    render(<GraphControls {...props} />)
    expectFixture(
      'button',
      'graph-controls-162',
      normalisedOuterHtml(screen.getByTitle('Download as PNG'))
    )
  })
})
