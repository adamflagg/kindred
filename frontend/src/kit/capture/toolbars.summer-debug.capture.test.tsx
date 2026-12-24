// Commit A for plan 06 (toolbars): the area filter bar and the solver, pipeline and parse filter rows,
// pinned on the unmigrated code. Setups follow pickers.debug.capture.test.tsx and the components' own tests.
import { render, screen } from '@testing-library/react'
import { beforeAll, describe, it, vi } from 'vitest'

import { ParseAnalysisFilters } from '../../components/debug/ParseAnalysisFilters'
import { PipelineBatchList } from '../../components/pipeline-debug/PipelineBatchList'
import AreaFilterBar from '../../components/session/AreaFilterBar'
import { SolverFiltersBar } from '../../pages/summer/SolverDebugPage/SolverFiltersBar'
import { DEFAULT_VISIBLE_COLUMNS } from '../../pages/summer/SolverDebugPage/solverColumns'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'

vi.mock('../../hooks/useSearchPersons', () => ({
  useSearchPersons: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useOriginalRequestsByCamper', () => ({
  useOriginalRequestsByCamper: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

// The virtualizer needs non-zero dimensions to render (as in PipelineBatchList.test).
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1024 })
})

const parseProps = {
  sessions: [
    { id: 'a', cm_id: 1000001, name: 'Session 1' },
    { id: 'b', cm_id: 1000002, name: 'Session 2' },
  ],
  selectedSessionCmId: null,
  onSessionChange: vi.fn(),
  selectedSourceField: null,
  onSourceFieldChange: vi.fn(),
  onSearchChange: vi.fn(),
  onReparseSelected: vi.fn(),
  onClearAll: vi.fn(),
  isReparsing: false,
  isClearing: false,
  selectedCount: 0,
}

describe('plan 06 capture: summer filter toolbars', () => {
  it('area-filter-bar', () => {
    const view = render(
      <AreaFilterBar
        selectedArea="girls"
        onAreaChange={vi.fn()}
        bunks={[]}
        campers={[]}
        defaultCapacity={12}
        agSessionCmIds={[]}
        showAgArea
      />
    )
    expectFixture(
      'toolbar',
      'area-filter-bar',
      outer(need(view.container.firstElementChild, 'area bar'))
    )
  })

  it('solver-filters', () => {
    const view = render(
      <SolverFiltersBar
        filters={{}}
        onFiltersChange={vi.fn()}
        visibleColumns={DEFAULT_VISIBLE_COLUMNS}
        onColumnsChange={vi.fn()}
        sessions={[
          { cm_id: 1000001, name: 'Session 1', year: 2026 },
          { cm_id: 1000002, name: 'Session 2', year: 2026 },
        ]}
        onExport={vi.fn()}
      />
    )
    expectFixture(
      'toolbar',
      'solver-filters',
      outer(need(view.container.firstElementChild, 'solver bar'))
    )
  })

  it('pipeline-filters', () => {
    render(
      <PipelineBatchList
        items={[]}
        filters={{}}
        onFiltersChange={vi.fn()}
        onRowClick={vi.fn()}
        isLoading={false}
      />
    )
    const search = screen.getByPlaceholderText('Search names...')
    expectFixture(
      'toolbar',
      'pipeline-filters',
      outer(need(search.closest('form')?.parentElement?.parentElement, 'pipeline row'))
    )
  })

  it('parse-filters and parse-filters-typed', () => {
    const empty = render(<ParseAnalysisFilters {...parseProps} searchQuery="" />)
    expectFixture(
      'toolbar',
      'parse-filters',
      outer(need(empty.container.firstElementChild, 'parse card'))
    )
    empty.unmount()
    const typed = render(<ParseAnalysisFilters {...parseProps} searchQuery="Emma" />)
    expectFixture(
      'toolbar',
      'parse-filters-typed',
      outer(need(typed.container.firstElementChild, 'typed parse card'))
    )
  })
})
