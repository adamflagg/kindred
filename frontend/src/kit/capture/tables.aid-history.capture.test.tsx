// Commit A for plan 04 (tables, Camperships History): the history ledger table with every operation
// open, so its detail cell and the panel tables (rows, footer band) are drawn.
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'

import type { ApiAidHistoryOperationDetail } from '../../types/api-types'
import type { AidView } from '../../components/camperships/view/asOf'
import {
  DETAIL_POSTED,
  DETAIL_RELEASE,
  DETAIL_RULES_APPROVE,
  DETAIL_SHARE,
  OP_POSTED,
  OP_RELEASE,
  OP_RULES_APPROVE,
  OP_SHARE,
} from '../../components/camperships/season/historyFixtures'
import { HistoryTable } from '../../components/camperships/season/HistoryTable'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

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

beforeEach(() => {
  reads = {
    [OP_SHARE.operation_id]: loaded(DETAIL_SHARE),
    [OP_RELEASE.operation_id]: loaded(DETAIL_RELEASE),
    [OP_POSTED.operation_id]: loaded(DETAIL_POSTED),
    [OP_RULES_APPROVE.operation_id]: loaded(DETAIL_RULES_APPROVE),
  }
})

describe('HistoryTable', () => {
  it('aid-history-table', () => {
    const operations = [OP_SHARE, OP_RELEASE, OP_POSTED, OP_RULES_APPROVE]
    const { container } = render(
      <MemoryRouter>
        <HistoryTable
          operations={operations}
          open={[OP_POSTED.operation_id, OP_RELEASE.operation_id]}
          onToggle={onToggle}
          view={VIEW}
        />
      </MemoryRouter>
    )
    expectFixture('table', 'aid-history-table', tablesOf(container))
  })
})
