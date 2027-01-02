/**
 * The weekend board's swap (kindred#3667): the board redraws at once, one request carries everyone, one toast says
 * how it went. Fictional data throughout.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BatchMoveError } from '../services/batchMove'
import type { LodgingUnitRow, RosterPartyRow, WeekendRoster } from '../types/lodging'
import { queryKeys } from '../utils/queryKeys'
import { useLodgingPlacement } from './useLodgingPlacement'
import { useSpaceSwap } from './useSpaceSwap'

const swapSpaces = vi.fn()
const placeParty = vi.fn()
vi.mock('../services/lodgingApi', () => ({
  placeParty: (...args: unknown[]) => placeParty(...args),
  unplaceParty: vi.fn(),
  swapSpaces: (...args: unknown[]) => swapSpaces(...args),
}))

vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

const toastError = vi.fn()
const toastSuccess = vi.fn()
vi.mock('react-hot-toast', () => ({
  default: {
    error: (...args: unknown[]) => toastError(...args),
    success: (...args: unknown[]) => toastSuccess(...args),
  },
}))

const YEAR = 2026
const SESSION = 1000001
const SCENARIO = 'scn7x2k9qw3mnbv'
const KEY = queryKeys.weekendRoster(YEAR, SESSION, SCENARIO)

const cedar: LodgingUnitRow = { unit_id: 'u1', code: 'cedar', name: 'Cedar' }
const birch: LodgingUnitRow = { unit_id: 'u2', code: 'birch', name: 'Birch' }

function placed(id: number, name: string, unit: LodgingUnitRow): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: id,
    display_name: name,
    unit_code: unit.code,
    unit_name: unit.name,
    unit_codes: [unit.code],
  }
}

const START: WeekendRoster = {
  year: YEAR,
  session_cm_id: SESSION,
  session_name: 'Weekend 1',
  parties: [placed(1000001, 'Johnson', cedar), placed(1000002, 'Garcia', birch)],
  units: [cedar, birch],
}

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function where(): Record<string, string | undefined> {
  const cached = client.getQueryData<WeekendRoster>(KEY)
  return Object.fromEntries((cached?.parties ?? []).map((p) => [p.display_name, p.unit_code]))
}

const SWAPPED = { Johnson: 'birch', Garcia: 'cedar' }
const UNTOUCHED = { Johnson: 'cedar', Garcia: 'birch' }
const INTENT = { source: cedar, target: birch, movedText: '2 families moved' }

function renderSwap(scenario = SCENARIO) {
  return renderHook(() => useSpaceSwap({ year: YEAR, sessionCmId: SESSION, scenario }), {
    wrapper,
  }).result
}

beforeEach(() => {
  vi.clearAllMocks()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  client.setQueryData(KEY, START)
})

describe('useSpaceSwap', () => {
  it('redraws the board before the save is answered', async () => {
    let answer: () => void = () => undefined
    swapSpaces.mockReturnValue(
      new Promise<void>((resolve) => {
        answer = resolve
      })
    )
    const result = renderSwap()
    let swapping: Promise<void> = Promise.resolve()
    act(() => {
      swapping = result.current.swap(INTENT)
    })

    await waitFor(() => {
      expect(where()).toEqual(SWAPPED)
    })
    expect(toastSuccess).not.toHaveBeenCalled()
    await act(async () => {
      answer()
      await swapping
    })
  })

  it('sends one request naming the two spaces, and says who moved once', async () => {
    swapSpaces.mockResolvedValue(undefined)
    const result = renderSwap()
    await act(() => result.current.swap(INTENT))

    expect(swapSpaces).toHaveBeenCalledTimes(1)
    expect(swapSpaces.mock.calls[0]?.[1]).toEqual({
      year: YEAR,
      sessionCmId: SESSION,
      scenario: SCENARIO,
      unitId: 'u1',
      withUnitId: 'u2',
    })
    expect(toastSuccess.mock.calls.map((call) => call[0] as string)).toEqual(['2 families moved'])
    expect(toastError).not.toHaveBeenCalled()
  })

  it('puts everyone back and repeats the server’s reason when it refuses', async () => {
    swapSpaces.mockRejectedValue(new BatchMoveError('Rename one first.', 409))
    const result = renderSwap()
    await act(() => result.current.swap(INTENT))

    expect(where()).toEqual(UNTOUCHED)
    expect(toastError.mock.calls.map((call) => call[0] as string)).toEqual(['Rename one first.'])
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  it('says why when the weekend was cancelled', async () => {
    const sentence = "This weekend was cancelled, so its board can't be changed."
    swapSpaces.mockRejectedValue(new BatchMoveError(sentence, 404))
    const result = renderSwap()
    await act(() => result.current.swap(INTENT))

    expect(where()).toEqual(UNTOUCHED)
    expect(toastError.mock.calls.map((call) => call[0] as string)).toEqual([sentence])
  })

  it('says nobody was moved when the save failed', async () => {
    swapSpaces.mockRejectedValue(new BatchMoveError('boom', 500))
    const result = renderSwap()
    await act(() => result.current.swap(INTENT))

    expect(where()).toEqual(UNTOUCHED)
    expect(toastError).toHaveBeenCalledWith('Swap failed — nobody was moved')
  })

  it('does not say nobody was moved when the answer was lost', async () => {
    swapSpaces.mockRejectedValue(new BatchMoveError('no answer', 0))
    const result = renderSwap()
    await act(() => result.current.swap(INTENT))

    expect(toastError).toHaveBeenCalledWith(
      'Swap: the save could not be confirmed. Check the board before trying again.'
    )
  })

  it('leaves a newer change alone when the swap fails behind it', async () => {
    let refuse: (error: Error) => void = () => undefined
    swapSpaces.mockReturnValue(
      new Promise<void>((_resolve, reject) => {
        refuse = reject
      })
    )
    const result = renderSwap()
    let swapping: Promise<void> = Promise.resolve()
    act(() => {
      swapping = result.current.swap(INTENT)
    })
    await waitFor(() => {
      expect(where()).toEqual(SWAPPED)
    })
    const newer = { ...START, parties: [placed(1000001, 'Johnson', birch)] }
    client.setQueryData(KEY, newer)

    await act(async () => {
      refuse(new BatchMoveError('boom', 500))
      await swapping
    })
    expect(where()).toEqual({ Johnson: 'birch' })
  })

  it.each([
    ['a save', () => swapSpaces.mockResolvedValue(undefined)],
    ['a failure', () => swapSpaces.mockRejectedValue(new BatchMoveError('boom', 500))],
  ])(
    'refetches the roster once after %s, with everything a write-in or a placement moves',
    async (_, arrange) => {
      arrange()
      const invalidate = vi.spyOn(client, 'invalidateQueries')
      const result = renderSwap()
      await act(() => result.current.swap(INTENT))

      const keys = invalidate.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey))
      const count = (key: readonly unknown[]) =>
        keys.filter((k) => k === JSON.stringify(key)).length
      expect(count(queryKeys.weekendRosterPrefix())).toBe(1)
      expect(count(queryKeys.weekendSummaryPrefix())).toBe(1)
      expect(count(queryKeys.pushPreviewPrefix())).toBe(1)
      expect(count(queryKeys.scenarioComparePrefix())).toBe(1)
      expect(count(queryKeys.jotformPrefix())).toBe(1)
    }
  )

  // The server moves whoever its rows say is in the space, and the board already shows the move before this one.
  it.each(['swap', 'drag'])(
    'waits for a %s still being saved, and draws at once',
    async (first) => {
      let saved: () => void = () => undefined
      const slow = new Promise<void>((resolve) => {
        saved = resolve
      })
      const maple: LodgingUnitRow = { unit_id: 'u3', code: 'maple', name: 'Maple' }
      client.setQueryData(KEY, { ...START, units: [cedar, birch, maple] })
      swapSpaces.mockResolvedValue(undefined)
      ;(first === 'swap' ? swapSpaces : placeParty).mockReturnValueOnce(slow)
      const options = { year: YEAR, sessionCmId: SESSION, scenario: SCENARIO }
      const { result } = renderHook(
        () => ({ ...useSpaceSwap(options), ...useLodgingPlacement(options) }),
        { wrapper }
      )
      const calls = () => swapSpaces.mock.calls.length + placeParty.mock.calls.length

      let pending: Array<Promise<void>> = []
      act(() => {
        pending = [
          first === 'swap'
            ? result.current.swap(INTENT)
            : result.current.move({
                kind: 'place',
                party: placed(1000001, 'Johnson', cedar),
                unitId: 'u2',
                unitCode: 'birch',
                unitName: 'Birch',
              }),
        ]
      })
      await waitFor(() => {
        expect(calls()).toBe(1)
      })
      act(() => {
        pending.push(
          result.current.swap({ source: birch, target: maple, movedText: '1 family moved' })
        )
      })
      await waitFor(() => {
        expect(where()['Johnson']).toBe('maple')
      })
      expect(calls()).toBe(1)

      await act(async () => {
        saved()
        await Promise.all(pending)
      })
      expect(calls()).toBe(2)
      expect(swapSpaces.mock.calls.at(-1)?.[1]).toMatchObject({ unitId: 'u2', withUnitId: 'u3' })
    }
  )

  it('never writes to the CampMinder board', async () => {
    const result = renderSwap('')
    await expect(result.current.swap(INTENT)).rejects.toThrow('Select a scenario')
    expect(swapSpaces).not.toHaveBeenCalled()
  })
})

describe('a swap made just before another plan is opened', () => {
  const HERE = { year: YEAR, sessionCmId: SESSION, scenario: SCENARIO }
  const ELSEWHERE = { ...HERE, scenario: 'scnotherplan001' }
  const DRAG = {
    kind: 'place' as const,
    party: placed(1000001, 'Johnson', cedar),
    unitId: 'u2',
    unitCode: 'birch',
    unitName: 'Birch',
  }

  function renderBoth() {
    return renderHook(
      (board: typeof HERE) => ({ ...useSpaceSwap(board), ...useLodgingPlacement(board) }),
      { wrapper, initialProps: HERE }
    )
  }

  it.each(['drag', 'swap'])(
    'is saved in its own plan, as is the %s before it, and the plan goes on saving',
    async (first) => {
      let saved: () => void = () => undefined
      swapSpaces.mockResolvedValue(undefined)
      placeParty.mockResolvedValue(undefined)
      ;(first === 'swap' ? swapSpaces : placeParty).mockReturnValueOnce(
        new Promise<void>((resolve) => {
          saved = resolve
        })
      )
      const { result, rerender } = renderBoth()
      const plans = () =>
        [...placeParty.mock.calls, ...swapSpaces.mock.calls].map(
          (call) => (call[1] as typeof HERE).scenario
        )

      act(() => {
        const both = [() => result.current.move(DRAG), () => result.current.swap(INTENT)]
        for (const save of first === 'drag' ? both : both.reverse()) void save()
      })
      await waitFor(() => {
        expect(plans()).toHaveLength(1)
      })
      rerender(ELSEWHERE)
      act(() => {
        saved()
      })
      await waitFor(() => {
        expect(plans()).toEqual([SCENARIO, SCENARIO])
      })

      rerender(HERE)
      await act(() => result.current.move(DRAG))
      expect(plans()).toEqual([SCENARIO, SCENARIO, SCENARIO])
    }
  )

  it('is undone in its own plan when it is refused', async () => {
    let refuse: (error: Error) => void = () => undefined
    swapSpaces.mockReturnValue(
      new Promise<void>((_resolve, reject) => {
        refuse = reject
      })
    )
    const { result, rerender } = renderBoth()
    let swapping: Promise<void> = Promise.resolve()
    act(() => {
      swapping = result.current.swap(INTENT)
    })
    await waitFor(() => {
      expect(where()).toEqual(SWAPPED)
    })
    rerender(ELSEWHERE)
    await act(async () => {
      refuse(new BatchMoveError('boom', 500))
      await swapping
    })
    expect(where()).toEqual(UNTOUCHED)
  })
})
