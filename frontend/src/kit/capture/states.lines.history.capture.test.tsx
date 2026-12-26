// Capture proof for family `state` (07b, commit A): history table lines and the compare table empty state.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
/**
 * Season › History's table (spec §7.6; D49; history.html B): one line per operation, opening to its
 * rows. The detail read is mocked; the rows are historyFixtures' invented season.
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

import type { ApiAidHistoryOperation, ApiAidHistoryOperationDetail } from '../../types/api-types'
import type { AidView } from '../../components/camperships/view/asOf'
import { DETAIL_POSTED, OP_POSTED } from '../../components/camperships/season/historyFixtures'
import { HistoryTable } from '../../components/camperships/season/HistoryTable'

interface Read {
  data: ApiAidHistoryOperationDetail | undefined
  isLoading: boolean
  error: Error | null
  refetch: () => Promise<unknown>
}
let reads: Record<string, Read>
const refetch = vi.fn<() => Promise<unknown>>(() => Promise.resolve())
const loaded = (data: ApiAidHistoryOperationDetail): Read => ({
  data,
  isLoading: false,
  error: null,
  refetch,
})
vi.mock('../../hooks/camperships/useAidHistory', () => ({
  useAidHistoryOperation: (id: string) =>
    reads[id] ?? { data: undefined, isLoading: true, error: null, refetch },
}))

// The season's session names (useAidSessionRecords), asked for the page's own season.
const sessionNames = new Map([
  [9300101, { name: 'Session 1', session_type: 'main' }],
  [9300102, { name: 'Session 2', session_type: 'main' }],
  [1000102, { name: 'Session 2', session_type: 'main' }],
])
vi.mock('../../hooks/camperships/useAidSessionNames', () => ({
  useAidSessionRecords: (year: number) => (year === 2027 ? sessionNames : undefined),
}))

const VIEW: AidView = { year: 2027, asOf: { kind: 'live' } }
const onToggle = vi.fn<(id: string) => void>()

function renderTable(
  open: string[],
  operations: ApiAidHistoryOperation[] = [OP_POSTED],
  extra: Partial<Parameters<typeof HistoryTable>[0]> = {}
) {
  return render(
    <MemoryRouter>
      <HistoryTable
        operations={operations}
        open={open}
        onToggle={onToggle}
        view={VIEW}
        {...extra}
      />
    </MemoryRouter>
  )
}

beforeEach(() => {
  onToggle.mockClear()
  refetch.mockClear()
  reads = { [OP_POSTED.operation_id]: loaded(DETAIL_POSTED) }
})

describe('state capture: history lines', () => {
  it('HistoryTable no match', () => {
    renderTable([], [], { onClearFilters: () => {} })
    expectFixture(
      'state',
      'history-table-no-match',
      normalisedOuterHtml(
        screen.getByText('No operations match these filters.').parentElement as Element
      )
    )
  })
  it('HistoryTable tail', () => {
    renderTable([], [OP_POSTED], { tail: 'Loading the next page…' })
    expectFixture(
      'state',
      'history-table-tail',
      normalisedOuterHtml(screen.getByText('Loading the next page…').parentElement as Element)
    )
  })
  it('HistoryTable rows loading', () => {
    reads[OP_POSTED.operation_id] = { data: undefined, isLoading: true, error: null, refetch }
    renderTable([OP_POSTED.operation_id])
    expectFixture(
      'state',
      'history-table-rows-loading',
      normalisedOuterHtml(screen.getByText('Loading its rows…'))
    )
  })
  it('HistoryTable rows failed', () => {
    reads[OP_POSTED.operation_id] = {
      data: undefined,
      isLoading: false,
      error: new Error('boom'),
      refetch,
    }
    renderTable([OP_POSTED.operation_id])
    expectFixture(
      'state',
      'history-table-rows-failed',
      normalisedOuterHtml(screen.getByText("Its rows didn't load.").parentElement as Element)
    )
  })
  it('HistoryTable rows not in the log', () => {
    reads[OP_POSTED.operation_id] = {
      data: undefined,
      isLoading: false,
      error: Object.assign(new Error('missing'), { status: 404 }),
      refetch,
    }
    renderTable([OP_POSTED.operation_id])
    expectFixture(
      'state',
      'history-table-rows-not-in-log',
      normalisedOuterHtml(screen.getByText('This operation is not in the log you can read.'))
    )
  })
})
