/**
 * A move made just before staff open another plan or session: it is saved, and read again, where it was made.
 * Against the real solver service and a stubbed fetch. Fictional data throughout.
 */
import { createElement, type ReactNode } from 'react'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { pb } from '../../lib/pocketbase'
import { useCamperMovement, type UseCamperMovementReturn } from './useCamperMovement'

const HERE = { session: '1000001', year: 2026, plan: 'scnplana0000001' }
const OTHERS: Array<[string, typeof HERE]> = [
  ['plan', { ...HERE, plan: 'scnplanb0000001' }],
  ['session', { session: '1000002', year: 2026, plan: 'scnplanb0000001' }],
  ['season', { ...HERE, year: 2025 }],
]
const SAVES: Array<[string, (hook: UseCamperMovementReturn) => Promise<boolean>]> = [
  ['one camper', (hook) => hook.moveCamper('2001:1000001', 'bunk-10')],
  ['several', (hook) => hook.moveCampers([{ camperId: '2001:1000001', bunkId: 'bunk-10' }])],
]
const CASES = SAVES.flatMap(([who, save]) =>
  OTHERS.map(([what, next]) => ({ who, save, what, next }))
)

const fetchWithAuth = vi.fn()
let client: QueryClient

const answer = () =>
  new Response(JSON.stringify({ changed: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

function setup() {
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children)
  return renderHook(
    ({ session, year, plan }: typeof HERE) =>
      useCamperMovement({
        selectedSession: session,
        currentYear: year,
        currentScenario: { id: plan },
        fetchWithAuth,
      }),
    { wrapper, initialProps: HERE }
  )
}

beforeEach(() => {
  fetchWithAuth.mockReset().mockImplementation(() => Promise.resolve(answer()))
  vi.spyOn(pb, 'collection').mockReturnValue({
    getOne: (id: string) => Promise.resolve({ id, cm_id: 10 }),
  } as never)
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
})

afterEach(() => {
  onlineManager.setOnline(true)
  vi.restoreAllMocks()
})

describe('useCamperMovement when another board is opened before the save is done', () => {
  it.each(CASES)(
    'saves $who where they were moved, once the connection is back, when another $what is opened',
    async ({ save, next }) => {
      onlineManager.setOnline(false)
      const { result, rerender } = setup()
      let saving: Promise<boolean> = Promise.resolve(false)
      act(() => {
        saving = save(result.current)
      })
      await waitFor(() => {
        expect(result.current.isMoving).toBe(true)
      })
      rerender(next)
      await act(async () => {
        onlineManager.setOnline(true)
        await saving
      })

      expect(fetchWithAuth).toHaveBeenCalledTimes(1)
      const [url, init] = fetchWithAuth.mock.calls[0] as [string, RequestInit]
      expect(url).toContain(`/scenarios/${HERE.plan}/`)
      expect(JSON.parse(init.body as string)).toMatchObject({ year: HERE.year })
    }
  )

  it.each(SAVES)(
    'reads the session %s moved in again, not the one opened since',
    async (_, save) => {
      let saved: () => void = () => undefined
      fetchWithAuth.mockReturnValue(
        new Promise<Response>((resolve) => {
          saved = () => {
            resolve(answer())
          }
        })
      )
      const campers = (session: string) => ['campers', session, 'agSessions', HERE.year]
      client.setQueryData(campers('1000001'), [])
      client.setQueryData(campers('1000002'), [])
      const { result, rerender } = setup()
      let saving: Promise<boolean> = Promise.resolve(false)
      act(() => {
        saving = save(result.current)
      })
      await waitFor(() => {
        expect(fetchWithAuth).toHaveBeenCalledTimes(1)
      })
      rerender({ ...HERE, session: '1000002', plan: 'scnplanb0000001' })
      await act(async () => {
        saved()
        await saving
      })

      expect(client.getQueryState(campers('1000001'))?.isInvalidated).toBe(true)
      expect(client.getQueryState(campers('1000002'))?.isInvalidated).toBe(false)
    }
  )
})
