/** What a season's session list says to its page through a failed read and its Try again, with the real query. */
import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createWrapper } from '../test/testUtils'
import { useSessionOrder } from './useSessionOrder'

const getFullList = vi.hoisted(() => vi.fn())
vi.mock('../lib/pocketbase', () => ({ pb: { collection: () => ({ getFullList }) } }))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))

it('has failed until an answer comes, and is busy, not loading, while it is asked again', async () => {
  getFullList.mockRejectedValueOnce(new Error('no answer'))
  const { result } = renderHook(() => useSessionOrder(2025), { wrapper: createWrapper() })
  expect(result.current).toMatchObject({ isLoading: true, busy: false, failed: false })
  await waitFor(() => expect(result.current.failed).toBe(true))
  expect(result.current).toMatchObject({ isLoading: false, busy: false })

  let answer: (rows: object[]) => void = () => undefined
  getFullList.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  act(() => void result.current.refetch())
  await waitFor(() => expect(result.current.busy).toBe(true))
  expect(result.current).toMatchObject({ isLoading: false, failed: true })

  act(() =>
    answer([{ cm_id: 1, name: 'Session 2', session_type: 'main', start_date: '2025-06-08' }])
  )
  await waitFor(() => expect(result.current.failed).toBe(false))
  expect(result.current).toMatchObject({ isLoading: false, busy: false })
  expect(result.current.sessions).toHaveLength(1)
})
