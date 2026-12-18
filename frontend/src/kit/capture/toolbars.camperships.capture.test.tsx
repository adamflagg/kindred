// Commit A for plan 06 (toolbars): the Camperships toolbar pieces that take plain props, pinned on the unmigrated
// code. Props follow ScenarioControls.test.tsx, GridFiltersBar.test.tsx, LeadLine.test.tsx, StatusSlot.test.tsx and
// HistoryFilters.test.tsx.
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { GridFiltersBar } from '../../components/camperships/requests/GridFiltersBar'
import type { ProgramGroup } from '../../components/camperships/requests/programLabel'
import { StatusSlot } from '../../components/camperships/requests/StatusSlot'
import { HistoryFilters } from '../../components/camperships/season/HistoryFilters'
import type { HistoryFilters as Filters } from '../../components/camperships/season/historyModel'
import { ScenarioPile } from '../../components/camperships/season/scenarios/ScenarioControls'
import { LeadLine, type LeadState } from '../../components/camperships/season/rules/LeadLine'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'

const GROUPS: readonly ProgramGroup[] = [
  {
    pool: { value: 'pool_a', label: 'Pool A' },
    programs: [
      { value: 'quest', label: 'Quest' },
      { value: 'summer', label: 'Summer' },
    ],
  },
  { pool: null, programs: [{ value: 'not_aided', label: 'Not aided' }] },
]

const NONE: Filters = {
  kind: null,
  actor: null,
  since: null,
  until: null,
  q: '',
  intake: false,
  page: 1,
}
const COUNTS = [
  { kind: 'rules' as const, operations: 15 },
  { kind: 'offers' as const, operations: 73 },
  { kind: 'money' as const, operations: 7 },
  { kind: 'holds' as const, operations: 4 },
  { kind: 'grants' as const, operations: 13 },
]

const FINANCE: LeadState = {
  kind: 'finance',
  show: 'draft',
  draftVersion: 4,
  approvedVersion: 3,
  hold: null,
  draftHref: '/d',
  approvedHref: '/a',
}

function lead(state: LeadState) {
  return render(
    <MemoryRouter>
      <LeadLine state={state} onAll={vi.fn()} />
    </MemoryRouter>
  )
}

describe('plan 06 capture: Camperships toolbar pieces', () => {
  it('scenario-lead', () => {
    render(
      <ScenarioPile
        pill="180 applications · as of Feb 3, 2:10 pm"
        lead={{ held: '180 held', when: 'Feb 3, 2:10 pm' }}
        onUpdate={vi.fn()}
      />
    )
    expectFixture(
      'toolbar',
      'scenario-lead',
      outer(need(screen.getByText('180 held'), 'pile lead'))
    )
  })

  it('grid-filters-label', () => {
    render(
      <GridFiltersBar
        groups={GROUPS}
        program={null}
        pool={null}
        round={null}
        onChange={vi.fn()}
        onProgramPool={vi.fn()}
      />
    )
    expectFixture(
      'toolbar',
      'grid-filters-label',
      outer(need(screen.getByText('Program').parentElement, 'grid filters label'))
    )
  })

  it('lead-line-draft, lead-line-hold, lead-line-registrar, lead-line-receipt', () => {
    const draft = lead(FINANCE)
    expectFixture(
      'toolbar',
      'lead-line-draft',
      outer(need(draft.container.firstElementChild, 'draft lead'))
    )
    draft.unmount()
    const hold = lead({ ...FINANCE, hold: 'edit' })
    expectFixture(
      'toolbar',
      'lead-line-hold',
      outer(need(hold.container.firstElementChild, 'hold lead'))
    )
    hold.unmount()
    const registrar = lead({ kind: 'registrar', version: 3 })
    expectFixture(
      'toolbar',
      'lead-line-registrar',
      outer(need(registrar.container.firstElementChild, 'registrar lead'))
    )
    registrar.unmount()
    const receipt = lead({
      kind: 'receipt',
      words: 'Rules v3 · approved Oct 8, 2026',
      version: 3,
      backHref: '/aid/season/rules?year=2027',
    })
    expectFixture(
      'toolbar',
      'lead-line-receipt',
      outer(need(receipt.container.firstElementChild, 'receipt lead'))
    )
  })

  it('status-slot-muted, status-slot-ok, status-slot-warn', () => {
    for (const tone of ['muted', 'ok', 'warn'] as const) {
      const view = render(
        <StatusSlot
          status={{
            text: tone === 'muted' ? '3 checked' : '✓ Added',
            title: tone === 'muted' ? '3 checked' : '✓ Added',
            tone,
            ...(tone === 'ok' ? { dismiss: 'result' as const } : {}),
          }}
          onDismiss={vi.fn()}
        />
      )
      expectFixture(
        'toolbar',
        `status-slot-${tone}`,
        outer(need(view.container.firstElementChild, `status slot ${tone}`))
      )
      view.unmount()
    }
  })

  it('history-search', () => {
    render(
      <HistoryFilters
        filters={NONE}
        actors={['finance@example.com', 'system:intake']}
        kindCounts={COUNTS}
        total={112}
        canSeeRules
        counting={false}
        onChange={vi.fn()}
        onClear={vi.fn()}
      />
    )
    expectFixture(
      'toolbar',
      'history-search',
      outer(need(screen.getByRole('searchbox', { name: 'Search' }).closest('form'), 'history form'))
    )
  })
})
