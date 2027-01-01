/** Reset to Defaults writes one setting at a time, so part of it can land. */
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { queryKeys } from '../utils/queryKeys'
import { useResetSolverConfig } from './useSolverConfigMutation'

const { update } = vi.hoisted(() => ({ update: vi.fn() }))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getFullList: () =>
        Promise.resolve([
          { id: 'first', value: 3, metadata: { default_value: 1 } },
          { id: 'second', value: 3, metadata: { default_value: 2 } },
        ]),
      update,
    }),
  },
}))

let client: QueryClient
const pageIsStale = () => client.getQueryState(queryKeys.solverConfig())?.isInvalidated

beforeEach(() => {
  update.mockReset()
  client = new QueryClient()
  client.setQueryData(queryKeys.solverConfig(), {})
})

function resetHook() {
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children)
  return renderHook(() => useResetSolverConfig(), { wrapper }).result
}

it('loads the settings again after a reset that failed halfway, once every write has ended', async () => {
  let finishSecond = (_: unknown) => {}
  update.mockImplementation((id: string) =>
    id === 'first'
      ? Promise.reject(new Error('offline'))
      : new Promise((resolve) => (finishSecond = resolve))
  )
  const hook = resetHook()
  await act(async () => {
    const failed = expect(hook.current.mutateAsync()).rejects.toThrow('offline')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(pageIsStale()).toBe(false)
    finishSecond({})
    await failed
  })
  expect(pageIsStale()).toBe(true)
})

it('loads them again after a reset that worked', async () => {
  update.mockResolvedValue({})
  const hook = resetHook()
  await act(() => hook.current.mutateAsync())
  expect(update.mock.calls).toEqual([
    ['first', { value: 1 }],
    ['second', { value: 2 }],
  ])
  expect(pageIsStale()).toBe(true)
})
