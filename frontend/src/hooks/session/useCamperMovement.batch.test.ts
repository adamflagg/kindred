/**
 * moveCampers: several campers in ONE request that saves everyone or nobody (kindred#2865), against the real
 * solver service and a stubbed fetch.
 */
import { createElement, type ReactNode } from 'react'
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { toast } from '../../kit/toast'
import { pb } from '../../lib/pocketbase'
import { moveFailureMessage } from '../../services/batchMove'
import { useCamperMovement } from './useCamperMovement'

const MOVES = [
  { camperId: '2001:1000001', bunkId: 'bunk-10' },
  { camperId: '2002:1000001', bunkId: 'bunk-10' },
  // An all-gender camper on the main session's board: their own session travels with them.
  { camperId: '2003:1000002', bunkId: 'bunk-9' },
  { camperId: '2004:1000001', bunkId: null },
]

const fetchWithAuth = vi.fn()
const getOne = vi.fn((id: string) => Promise.resolve({ id, cm_id: id === 'bunk-10' ? 10 : 9 }))
let invalidated: unknown[]

function setup(currentScenario: { id: string } | null = { id: 'scn1' }) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  invalidated = []
  vi.spyOn(queryClient, 'invalidateQueries').mockImplementation((filters) => {
    invalidated.push(JSON.stringify(filters?.queryKey))
    return Promise.resolve()
  })
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children)
  return renderHook(
    () =>
      useCamperMovement({
        selectedSession: '1000001',
        currentYear: 2026,
        currentScenario,
        fetchWithAuth,
      }),
    { wrapper }
  ).result
}

const answer = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

async function failure(promise: Promise<unknown>): Promise<unknown> {
  let caught: unknown
  await act(async () => {
    await promise.catch((e: unknown) => {
      caught = e
    })
  })
  return caught
}

describe('useCamperMovement.moveCampers', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    fetchWithAuth.mockReset().mockResolvedValue(answer(200, { changed: true }))
    getOne.mockClear()
    vi.spyOn(pb, 'collection').mockReturnValue({ getOne } as never)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(toast, 'success').mockReturnValue('id')
    vi.spyOn(toast, 'error').mockReturnValue('id')
  })

  it('sends one request holding every move', async () => {
    const result = setup()
    await act(() => result.current.moveCampers(MOVES))

    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
    const [url, init] = fetchWithAuth.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/\/scenarios\/scn1\/assignments\/batch$/)
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body as string)).toEqual({
      session_cm_id: 1000001,
      year: 2026,
      moves: [
        { person_id: 2001, bunk_id: 10, session_cm_id: 1000001 },
        { person_id: 2002, bunk_id: 10, session_cm_id: 1000001 },
        { person_id: 2003, bunk_id: 9, session_cm_id: 1000002 },
        { person_id: 2004, bunk_id: null, session_cm_id: 1000001 },
      ],
    })
  })

  it('sends a camper with two cards once', async () => {
    // Enrolled in the main session and its all-gender one, so the board shows two cards for one person,
    // who has one row per scenario. The server refuses a person listed twice.
    const result = setup()
    await act(() =>
      result.current.moveCampers([
        { camperId: '2001:1000001', bunkId: 'bunk-10' },
        { camperId: '2002:1000001', bunkId: 'bunk-10' },
        { camperId: '2001:1000002', bunkId: 'bunk-10' },
      ])
    )
    const [, init] = fetchWithAuth.mock.calls[0] as [string, RequestInit]
    expect((JSON.parse(init.body as string) as { moves: unknown[] }).moves).toEqual([
      { person_id: 2001, bunk_id: 10, session_cm_id: 1000001 },
      { person_id: 2002, bunk_id: 10, session_cm_id: 1000001 },
    ])
  })

  it('looks each cabin up once, not once per camper', async () => {
    const result = setup()
    await act(() => result.current.moveCampers(MOVES))
    expect(getOne.mock.calls.map(([id]) => id).sort()).toEqual(['bunk-10', 'bunk-9'])
  })

  it('refreshes what a single move refreshes, once', async () => {
    let result = setup()
    await act(() => result.current.moveCamper('2001:1000001', 'bunk-10'))
    const single = invalidated

    fetchWithAuth.mockResolvedValue(answer(200, { changed: true }))
    result = setup()
    await act(() => result.current.moveCampers(MOVES))

    expect(single.length).toBeGreaterThan(0)
    expect(invalidated).toEqual(single)
  })

  it('leaves the toasts to the caller, whichever way it goes', async () => {
    const result = setup()
    await act(() => result.current.moveCampers(MOVES))
    fetchWithAuth.mockResolvedValue(answer(409, { detail: 'conflict' }))
    await failure(result.current.moveCampers(MOVES))

    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('refetches the board after a failure, which may mean it was out of date', async () => {
    fetchWithAuth.mockResolvedValue(answer(409, { detail: 'conflict' }))
    const result = setup()
    await failure(result.current.moveCampers(MOVES))
    expect(invalidated).toContain(JSON.stringify(['campers', '1000001']))
  })

  it('refetches the board after a failed single move too', async () => {
    fetchWithAuth.mockResolvedValue(answer(502, { detail: 'Upstream service error' }))
    const result = setup()
    await failure(result.current.moveCamper('2001:1000001', 'bunk-10'))
    expect(invalidated).toContain(JSON.stringify(['campers', '1000001']))
  })

  it('counts a save whose reply was cut off as moved: the 200 says it landed', async () => {
    fetchWithAuth.mockResolvedValue(new Response('', { status: 200 }))
    const result = setup()
    expect(await act(() => result.current.moveCampers(MOVES))).toBe(true)
  })

  it('sends nothing for no moves', async () => {
    const result = setup()
    await act(() => result.current.moveCampers([]))
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('refuses with no scenario open', async () => {
    const result = setup(null)
    const error = await failure(result.current.moveCampers(MOVES))
    expect(String(error)).toMatch(/scenario/i)
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  describe('what the caller can tell staff', () => {
    const NOBODY = 'Bunk swap failed — nobody was moved'
    const UNKNOWN =
      'Bunk swap: the save could not be confirmed. Check the board before trying again.'

    it.each([
      [400, NOBODY],
      [409, NOBODY],
      [502, NOBODY],
      [504, UNKNOWN],
    ])('a %i answer', async (status, message) => {
      fetchWithAuth.mockResolvedValue(answer(status, { detail: 'why' }))
      const result = setup()
      const error = await failure(result.current.moveCampers(MOVES))
      expect(moveFailureMessage('Bunk swap', error)).toBe(message)
    })

    it.each([502, 503])('a bare %i from the proxy: the API may have saved it', async (status) => {
      fetchWithAuth.mockResolvedValue(new Response('', { status }))
      const result = setup()
      const error = await failure(result.current.moveCampers(MOVES))
      expect(moveFailureMessage('Bunk swap', error)).toBe(UNKNOWN)
    })

    it('no answer at all: the request may have arrived', async () => {
      fetchWithAuth.mockRejectedValue(new TypeError('Failed to fetch'))
      const result = setup()
      const error = await failure(result.current.moveCampers(MOVES))
      expect(moveFailureMessage('Bunk swap', error)).toBe(UNKNOWN)
    })

    it('a failure before anything was sent', async () => {
      getOne.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      const result = setup()
      const error = await failure(result.current.moveCampers(MOVES))
      expect(fetchWithAuth).not.toHaveBeenCalled()
      expect(moveFailureMessage('Bunk swap', error)).toBe(NOBODY)
    })
  })
})
