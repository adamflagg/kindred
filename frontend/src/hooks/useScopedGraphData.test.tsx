import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ fetchWithAuth: vi.fn(), isAuthLoading: false }))
vi.mock('./useApiWithAuth', () => ({ useApiWithAuth: () => api }))
vi.mock('./useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))
vi.mock('./useCurrentYear', () => ({ useYear: () => 2026 }))

import { useScopedGraphData } from './useScopedGraphData'

let qc: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
)
const FILTER = {
  units: [],
  bunks: ['ag-8', 'ag-10'],
  gender: 'all' as const,
  edgeMode: 'strict' as const,
}
const answer = (id: number) =>
  new Response(
    JSON.stringify({
      nodes: [{ id, name: `Camper ${id}`, bunk_cm_id: id }],
      edges: [],
      metrics: {},
    })
  )

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  api.fetchWithAuth.mockReset()
})

it('reads every session it is given and draws them as one graph', async () => {
  api.fetchWithAuth.mockImplementation((url: string) =>
    Promise.resolve(answer(url.includes('/2000001/') ? 1 : 2))
  )
  const { result } = renderHook(() => useScopedGraphData([2000001, 2000002], FILTER), { wrapper })
  await waitFor(() => expect(result.current.data?.nodes.map((n) => n.id)).toEqual([1, 2]))
  const urls = api.fetchWithAuth.mock.calls.map(([url]) => String(url))
  expect(urls).toHaveLength(2)
  for (const url of urls) expect(url).toContain('bunks=ag-10%2Cag-8')
})

it('fails when one of them fails: half a graph would look like the whole one', async () => {
  api.fetchWithAuth.mockImplementation((url: string) =>
    Promise.resolve(url.includes('/2000001/') ? answer(1) : new Response('', { status: 500 }))
  )
  const { result } = renderHook(() => useScopedGraphData([2000001, 2000002], FILTER), { wrapper })
  await waitFor(() => expect(result.current.isError).toBe(true))
  expect(result.current.data).toBeUndefined()
})
