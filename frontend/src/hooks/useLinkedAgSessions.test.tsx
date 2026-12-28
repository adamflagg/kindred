import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

const getFullList = vi.fn()
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList }) },
}))
vi.mock('./useCurrentYear', () => ({ useYear: () => 2026 }))

import { useLinkedAgSessions } from './useLinkedAgSessions'

let qc: QueryClient

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  getFullList.mockReset()
})

const MAIN = { id: 'main1', cm_id: 1000001, session_type: 'main', parent_id: null }
const YOUNGER = { id: 'ag1', cm_id: 2000001, session_type: 'ag', parent_id: 1000001 }
const OLDER = { id: 'ag2', cm_id: 2000002, session_type: 'ag', parent_id: 1000001 }
const OTHER_PARENT = { id: 'ag3', cm_id: 2000003, session_type: 'ag', parent_id: 1000009 }

/** What the hook settles on: 1st read camp_sessions, 2nd read those groups' bunk_plans. */
async function groups(sessions: unknown[], plans?: unknown[]) {
  getFullList.mockResolvedValueOnce(sessions)
  if (plans) getFullList.mockResolvedValueOnce(plans)
  const { result } = renderHook(() => useLinkedAgSessions(1000001), { wrapper })
  await waitFor(() => expect(qc.isFetching()).toBe(0))
  return result.current
}

describe('useLinkedAgSessions', () => {
  it('returns the AG child cm_id when one exists with bunk_plans', async () => {
    const read = await groups([MAIN, YOUNGER], [{ id: 'bp1', session: 'ag1' }])
    expect(read.data).toEqual([2000001])
  })

  it('returns every all-gender group that has cabins, as the board shows them', async () => {
    const read = await groups(
      [MAIN, OLDER, YOUNGER, OTHER_PARENT],
      [
        { id: 'bp1', session: 'ag1' },
        { id: 'bp2', session: 'ag2' },
        { id: 'bp3', session: 'ag2' },
      ]
    )
    expect(read.data).toEqual([2000001, 2000002])
    expect(getFullList).toHaveBeenLastCalledWith({
      filter: 'year = 2026 && (session = "ag2" || session = "ag1")',
    })
  })

  it('leaves out a group with no cabins, and keeps the other', async () => {
    const read = await groups([MAIN, YOUNGER, OLDER], [{ id: 'bp2', session: 'ag2' }])
    expect(read.data).toEqual([2000002])
  })

  it('returns none when no AG child exists', async () => {
    expect((await groups([MAIN])).data).toEqual([])
    expect(getFullList).toHaveBeenCalledOnce()
  })

  it('returns none when the AG child has no bunk_plans', async () => {
    expect((await groups([MAIN, YOUNGER], [])).data).toEqual([])
  })
})
