import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'

const getFullList = vi.fn()
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList }) },
}))
vi.mock('./useCurrentYear', () => ({ useYear: () => 2026 }))

import { useBunkNames } from './useBunkNames'

let qc: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
)
const plan = (cm_id: number, name: string) => ({ expand: { bunk: { cm_id, name } } })

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  getFullList.mockReset()
})

it('names the cabins of every session it is given, each once', async () => {
  getFullList.mockResolvedValue([plan(903, 'AG-8'), plan(904, 'AG-10'), plan(903, 'AG-8')])
  const { result } = renderHook(() => useBunkNames([2000001, 2000002]), { wrapper })
  await waitFor(() => expect(result.current.data).toEqual({ 903: 'AG-8', 904: 'AG-10' }))
  expect(getFullList).toHaveBeenCalledWith({
    filter: '(session.cm_id = 2000001 || session.cm_id = 2000002) && year = 2026',
    expand: 'bunk',
  })
})

it('leaves out a plan whose cabin did not come with it', async () => {
  getFullList.mockResolvedValue([plan(903, 'AG-8'), {}])
  const { result } = renderHook(() => useBunkNames([2000001]), { wrapper })
  await waitFor(() => expect(result.current.data).toEqual({ 903: 'AG-8' }))
})

it('fails openly: a session whose cabins could not be read is not a session without cabins', async () => {
  getFullList.mockRejectedValue(new Error('server is down'))
  const { result } = renderHook(() => useBunkNames([1000001]), { wrapper })
  await waitFor(() => expect(result.current.isError).toBe(true))
  expect(result.current.data).toBeUndefined()
})
