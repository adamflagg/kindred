/**
 * A friend group save that ends after staff opened another weekend: the weekend it was made on is read again, and its
 * controls stay off until that read has landed. An edit sends the group's whole household list, so one made from the
 * list of before the save would take out a family just added. Fictional data throughout.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  useFriendGroupMutations,
  useWeekendFriendGroups,
  type FriendGroupMutations,
} from './useWeekendFriendGroups'

const api = vi.hoisted(() => ({
  fetchFriendGroups: vi.fn(),
  updateFriendGroup: vi.fn(),
  createFriendGroup: vi.fn(),
  deleteFriendGroup: vi.fn(),
}))
vi.mock('../services/friendGroupsApi', () => api)
vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../kit/toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }))

const HERE = { year: 2026, session: 1000001 }
const OTHERS = [
  ['weekend', { year: 2026, session: 1000002 }],
  ['season', { year: 2025, session: 1000001 }],
] as const
const SAVES: Array<
  [
    string,
    'createFriendGroup' | 'updateFriendGroup' | 'deleteFriendGroup',
    (m: FriendGroupMutations) => void,
  ]
> = [
  [
    'a new group',
    'createFriendGroup',
    (m) =>
      m.createGroup({
        ...HERE,
        session_cm_id: HERE.session,
        color: '#ec4899',
        household_cm_ids: [1, 2],
      }),
  ],
  ['an edit', 'updateFriendGroup', (m) => m.updateGroup('grp_1', { household_cm_ids: [1, 2, 3] })],
  ['a dissolve', 'deleteFriendGroup', (m) => m.deleteGroup('grp_1')],
]
const CASES = SAVES.flatMap(([what, call, save]) =>
  OTHERS.map(([other, next]) => ({ what, call, save, other, next }))
)

/** Every read of the groups so far, as `year/weekend`. */
const reads = () =>
  api.fetchFriendGroups.mock.calls.map(([, year, session]) => `${String(year)}/${String(session)}`)
const nameOf = ({ year, session }: { year: number; session: number }) => `${year}/${session}`

function setup() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(
    ({ year, session }: { year: number; session: number }) => ({
      query: useWeekendFriendGroups(year, session),
      mutations: useFriendGroupMutations(year, session),
    }),
    { wrapper, initialProps: HERE }
  )
}

/** A promise and the function that answers it. */
function held<T>(value: T) {
  let release: () => void = () => undefined
  const promise = new Promise<T>((resolve) => {
    release = () => {
      resolve(value)
    }
  })
  return { promise, release: () => act(async () => release()) }
}

beforeEach(() => {
  vi.clearAllMocks()
  api.fetchFriendGroups.mockImplementation((_fetch, year: number, session: number) =>
    Promise.resolve({ year, session_cm_id: session, groups: [] })
  )
})

describe('a friend group save that ends after another weekend was opened', () => {
  it.each(CASES)(
    '$what: reads its own weekend again, not the other $other',
    async ({ call, save, next }) => {
      const answer = held({ group_id: 'grp_1' })
      api[call].mockReturnValue(answer.promise)
      const { result, rerender } = setup()
      await waitFor(() => expect(result.current.query.isSuccess).toBe(true))
      act(() => save(result.current.mutations))
      await waitFor(() => expect(api[call]).toHaveBeenCalled())
      rerender(next)
      await waitFor(() => expect(reads()).toEqual([nameOf(HERE), nameOf(next)]))

      await answer.release()

      await waitFor(() => expect(reads()).toHaveLength(3))
      expect(reads().at(-1)).toBe(nameOf(HERE))
    }
  )

  it('a create that failed partway reads its own weekend again too', async () => {
    let fail: (error: Error) => void = () => undefined
    api.createFriendGroup.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject
      })
    )
    const { result, rerender } = setup()
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true))
    act(() => SAVES[0]?.[2](result.current.mutations))
    await waitFor(() => expect(api.createFriendGroup).toHaveBeenCalled())
    rerender(OTHERS[0][1])
    await act(async () => fail(new Error('down')))

    await waitFor(() => expect(reads()).toHaveLength(3))
    expect(reads().at(-1)).toBe(nameOf(HERE))
  })

  it.each(SAVES)(
    '%s: back before it is done, the controls stay off until the new list is there',
    async (_what, call, save) => {
      const answer = held({ group_id: 'grp_1' })
      api[call].mockReturnValue(answer.promise)
      const { result, rerender } = setup()
      await waitFor(() => expect(result.current.query.isSuccess).toBe(true))
      act(() => save(result.current.mutations))
      await waitFor(() => expect(result.current.mutations.isPending).toBe(true))

      rerender(OTHERS[0][1])
      expect(result.current.mutations.isPending).toBe(false)
      const read = held({ year: 2026, session_cm_id: HERE.session, groups: [] })
      await waitFor(() => expect(reads()).toHaveLength(2))
      api.fetchFriendGroups.mockReturnValue(read.promise)
      await answer.release()

      // Saved, and its weekend is being read again while the other one is still on screen.
      rerender(HERE)
      expect(result.current.mutations.isPending).toBe(true)
      await read.release()
      await waitFor(() => expect(result.current.mutations.isPending).toBe(false))
    }
  )
})
