/**
 * What a save on Geographic Data does to the rest of the app: every geo read is asked again, a refused save says so,
 * and a rename says when Analytics follows.
 */
import { act, renderHook, waitFor } from '@testing-library/react'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import toast from '../kit/toast'
import type { SavedNameItem } from '../types/api-generated'
import { queryKeys } from '../utils/queryKeys'
import {
  useApproveSuggested,
  useBatchResolveCoords,
  useCreateOverride,
  useMergeCanonical,
  useRejectSuggested,
  useUpdateOverride,
} from './useGeoData'
import { useUndoSavedName } from './useGeoSavedNames'

const fetchWithAuth = vi.fn<(url: string, options?: RequestInit) => Promise<Response>>()

vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../kit/toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

const useAutoFill = () => useBatchResolveCoords('school', 2026)
const useMerge = () => useMergeCanonical('school', 2026)
const useApprove = () => useApproveSuggested('school', 2026)
const useReject = () => useRejectSuggested('school', 2026)

/** One hook and what the page would save with it. */
function saving<TInput>(
  useMutationHook: () => { mutateAsync: (input: TInput) => Promise<unknown> },
  input: TInput
) {
  return function useSave() {
    const { mutateAsync } = useMutationHook()
    return () => mutateAsync(input)
  }
}

const place = { category: 'school', canonical_name: 'Oakwood Academy', year: 2026 }
const SAVES = {
  'a mapping': saving(useCreateOverride, {
    ...place,
    override_type: 'alias',
    raw_value: 'Oakwod',
  }),
  'a change to a saved row': saving(useUpdateOverride, {
    overrideId: 'ov1',
    data: { lat: 37.5, lng: -122 },
  }),
  'auto-fill': saving(useAutoFill, undefined),
  'a merge': saving(useMerge, { canonicalName: 'Oakwod', target: 'Oakwood Academy' }),
  'an approval': saving(useApprove, { canonicalName: 'Oakwood Academy' }),
  'a rejection': saving(useReject, { canonicalName: 'Oakwood Academy' }),
}

/** Reads another page, tab or checkbox may be holding: none is on screen here. */
const HELD = {
  "the map's spots": queryKeys.geoOverrideCoords(2026),
  "next season's map": queryKeys.geoOverrideCoords(2027),
  'the list behind Search all': queryKeys.geoAllCanonicals('school', 2026, false, true),
  'the in-use list': queryKeys.geoAllCanonicals('school', 2026, true, true),
  'the in-use list with everyone counted': queryKeys.geoAllCanonicals('school', 2026, true, false),
  'the spellings under a name': queryKeys.geoSources('school', 'Oakwood Academy', 2026, true),
}

function setUp(useSave: () => () => Promise<unknown>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  for (const key of Object.values(HELD)) client.setQueryData(key, 'held')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(useSave, { wrapper })
  return {
    client,
    save: () => act(async () => void (await result.current().catch(() => 'refused'))),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  fetchWithAuth.mockImplementation(() => Promise.resolve(Response.json({})))
})

describe.each(Object.entries(SAVES))('saving %s', (_name, useSave) => {
  it('asks again for every geo read the app is holding', async () => {
    const { client, save } = setUp(useSave)

    await save()

    await waitFor(() => {
      const stale = Object.entries(HELD).filter(
        ([, key]) => client.getQueryState(key)?.isInvalidated
      )
      expect(stale.map(([read]) => read)).toEqual(Object.keys(HELD))
    })
  })

  it('says so when the server refuses it, in words of its own', async () => {
    fetchWithAuth.mockResolvedValue(
      Response.json({ detail: 'Internal server error' }, { status: 500 })
    )
    const { save } = setUp(useSave)

    await save()

    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Try again in a minute\.$/))
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe('a save pressed without a connection', () => {
  interface Place {
    category: string
    year: number
  }
  const HERE: Place = { category: 'school', year: 2026 }
  const PRESSES: Array<[string, (place: Place) => () => Promise<unknown>]> = [
    [
      'auto-fill',
      function useSave({ category, year }) {
        const { mutateAsync } = useBatchResolveCoords(category, year)
        return () => mutateAsync(undefined)
      },
    ],
    [
      'a merge',
      function useSave({ category, year }) {
        const { mutateAsync } = useMergeCanonical(category, year)
        return () => mutateAsync({ canonicalName: 'Oakwod', target: 'Oakwood Academy' })
      },
    ],
    [
      'an approval',
      function useSave({ category, year }) {
        const { mutateAsync } = useApproveSuggested(category, year)
        return () => mutateAsync({ canonicalName: 'Oakwood Academy' })
      },
    ],
    [
      'a rejection',
      function useSave({ category, year }) {
        const { mutateAsync } = useRejectSuggested(category, year)
        return () => mutateAsync({ canonicalName: 'Oakwood Academy' })
      },
    ],
  ]
  const CASES = PRESSES.flatMap(([what, useSave]) => [
    { what, useSave, other: 'season', next: { ...HERE, year: 2025 } },
    { what, useSave, other: 'category', next: { ...HERE, category: 'city' } },
  ])

  it.each(CASES)(
    '$what stays where it was pressed when another $other is open once it is back',
    async ({ useSave, next }) => {
      fetchWithAuth.mockImplementation(() =>
        Promise.resolve(Response.json({ resolved: 0, not_placed: [], no_answer: [] }))
      )
      const client = new QueryClient()
      const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      )
      onlineManager.setOnline(false)
      let saving: Promise<unknown> = Promise.resolve()
      try {
        const { result, rerender } = renderHook(useSave, { wrapper, initialProps: HERE })
        act(() => {
          saving = result.current()
        })
        await waitFor(() => expect(client.isMutating()).toBe(1))
        rerender(next)
        expect(fetchWithAuth).not.toHaveBeenCalled()
      } finally {
        await act(async () => {
          onlineManager.setOnline(true)
          await saving
        })
      }
      expect(fetchWithAuth).toHaveBeenCalledTimes(1)
      const [url, init] = fetchWithAuth.mock.calls[0] ?? ['']
      const asked = `${url} ${String(init?.body)}`
      expect(asked).toContain('2026')
      expect(asked).toContain('school')
    }
  )
})

describe('a save still running when staff leave its list and come back', () => {
  const HERE: readonly [string, number] = ['school', 2026]
  const RUNNING: Array<[string, (place: readonly [string, number]) => [boolean, () => void]]> = [
    [
      'auto-fill',
      function useSave(place) {
        const { isPending, mutate } = useBatchResolveCoords(...place)
        return [isPending, () => mutate(undefined)]
      },
    ],
    [
      'a merge',
      function useSave(place) {
        const { isPending, mutate } = useMergeCanonical(...place)
        return [isPending, () => mutate({ canonicalName: 'Oakwod', target: 'Oakwood Academy' })]
      },
    ],
    [
      'an approval',
      function useSave(place) {
        const { isPending, mutate } = useApproveSuggested(...place)
        return [isPending, () => mutate({ canonicalName: 'Oakwood Academy' })]
      },
    ],
    [
      'a rejection',
      function useSave(place) {
        const { isPending, mutate } = useRejectSuggested(...place)
        return [isPending, () => mutate({ canonicalName: 'Oakwood Academy' })]
      },
    ],
  ]

  it.each(RUNNING)('%s keeps its button off there, and only there', async (_what, useSave) => {
    let answer: (response: Response) => void = () => undefined
    fetchWithAuth.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      })
    )
    const client = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { result, rerender } = renderHook(useSave, {
      wrapper,
      initialProps: HERE,
    })
    act(() => result.current[1]())
    await waitFor(() => expect(result.current[0]).toBe(true))
    rerender(['city', 2026])
    expect(result.current[0]).toBe(false)
    rerender(HERE)
    expect(result.current[0]).toBe(true)
    await act(async () => answer(Response.json({ resolved: 0, not_placed: [], no_answer: [] })))
    await waitFor(() => expect(result.current[0]).toBe(false))
  })
})

describe('a save the server refuses for good', () => {
  const ALL = {
    ...SAVES,
    'an undo': saving(useUndoSavedName, { id: 'ov1', becomes: 'Oakwood Academy' } as SavedNameItem),
  }
  const LEAD: Record<string, string> = {
    'auto-fill': "They aren't all filled in yet.",
    'an undo': "That wasn't undone.",
  }

  async function refuse(useSave: () => () => Promise<unknown>, status: number, detail: unknown) {
    fetchWithAuth.mockResolvedValue(Response.json({ detail }, { status }))
    await setUp(useSave).save()
    expect(toast.error).toHaveBeenCalledTimes(1)
    return vi.mocked(toast.error).mock.calls[0]?.[0]
  }

  it.each(Object.entries(ALL))('says what is wrong with %s', async (name, useSave) => {
    const words = await refuse(useSave, 400, 'The state is too long.')

    expect(words).toBe(`${LEAD[name] ?? "That wasn't saved."} The state is too long.`)
  })

  it('has words for a reason that is no sentence', async () => {
    const words = await refuse(SAVES['a mapping'], 422, [{ loc: ['body', 'lat'], msg: 'bad' }])

    expect(words).toBe("That wasn't saved. It can't be saved as it is.")
  })

  it('says it is not allowed, whoever refused it', async () => {
    const words = await refuse(SAVES['a mapping'], 403, 'Permission required: metrics.geo')

    expect(words).toBe("That wasn't saved. It isn't allowed. Ask an admin to look at it.")
  })
})

describe('when Analytics follows', () => {
  const LATER = 'Saved. Analytics shows it after the next sync.'

  it.each(['a merge', 'a mapping'] as const)('is said after %s', async (name) => {
    const { save } = setUp(SAVES[name])

    await save()

    expect(toast.success).toHaveBeenCalledWith(LATER)
  })

  it.each([
    ['coordinates', { ...place, override_type: 'canonical', lat: 37.5, lng: -122 }],
    [
      'an entry created under the name it had',
      { ...place, override_type: 'canonical', raw_value: 'Oakwood Academy' },
    ],
  ])('is not said after saving %s: no name changed', async (_name, data) => {
    const { save } = setUp(saving(useCreateOverride, data))

    await save()

    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe('what "Fill them all in" says when it is done', () => {
  const useFill = () => useBatchResolveCoords('city', 2026)
  const [bramblewick, thistlecombe, violet] = ['Bramblewick', 'Thistlecombe', 'Violet Springs']

  async function fill(
    resolved: number,
    not_placed: string[],
    listed?: string[],
    no_answer: string[] = []
  ) {
    fetchWithAuth.mockResolvedValue(Response.json({ resolved, not_placed, no_answer }))
    await setUp(saving(useFill, listed)).save()
    return {
      good: vi.mocked(toast.success).mock.calls.map(([words]) => words),
      bad: vi.mocked(toast.error).mock.calls.map(([words]) => words),
    }
  }

  it.each([
    ['all of several', 3, [], 'All 3 are on the map now.'],
    ['the only one', 1, [], 'It is on the map now.'],
    [
      'some',
      3,
      [bramblewick, violet],
      '3 are on the map now. 2 could not be placed. Add them by hand.',
    ],
    ['all but one', 1, [violet], '1 is on the map now. 1 could not be placed. Add it by hand.'],
    ['nothing, with nothing left', 0, [], 'They are all on the map already.'],
  ])('placed %s', async (_case, resolved, left, words) => {
    expect(await fill(resolved, left)).toEqual({ good: [words], bad: [] })
  })

  it.each([
    ['several', [bramblewick, violet], 'None of the 2 could be placed. Add them by hand.'],
    ['one', [violet], 'It could not be placed. Add it by hand.'],
  ])('placed none of %s', async (_case, left, words) => {
    expect(await fill(0, left)).toEqual({ good: [], bad: [words] })
  })

  it('says where the ones are that the list leaves out', async () => {
    expect(await fill(1, [bramblewick, thistlecombe, violet], [bramblewick])).toEqual({
      good: [
        '1 is on the map now. 3 could not be placed. Add them by hand. ' +
          'Untick "Active enrollees only" to see them all.',
      ],
      bad: [],
    })
  })

  // The next press asks about these again, so nobody has to type them in.
  it.each([
    [
      'some, the rest not found and not asked',
      2,
      [bramblewick, thistlecombe, violet],
      [violet],
      '2 are on the map now. 2 could not be placed. Add them by hand. ' +
        '1 could not be looked up. Try again in a minute.',
    ],
    [
      'some, the rest not asked',
      1,
      [bramblewick, violet],
      [bramblewick, violet],
      '1 is on the map now. 2 could not be looked up. Try again in a minute.',
    ],
  ])('placed %s', async (_case, resolved, left, unasked, words) => {
    expect(await fill(resolved, left, undefined, unasked)).toEqual({ good: [words], bad: [] })
  })

  it.each([
    [
      'several, none of them asked',
      [bramblewick, violet],
      [bramblewick, violet],
      'None of the 2 could be looked up. Try again in a minute.',
    ],
    ['one, not asked', [violet], [violet], 'It could not be looked up. Try again in a minute.'],
    [
      'two, one of them not asked',
      [bramblewick, violet],
      [violet],
      '1 could not be placed. Add it by hand. 1 could not be looked up. Try again in a minute.',
    ],
  ])('placed none of %s', async (_case, left, unasked, words) => {
    // The list leaves the unasked ones out: nobody has to find them there.
    const listed = left.filter((name) => !unasked.includes(name))
    expect(await fill(0, left, listed, unasked)).toEqual({ good: [], bad: [words] })
  })

  it('leaves that out when the list has them all', async () => {
    expect(await fill(0, [violet], [bramblewick, violet])).toEqual({
      good: [],
      bad: ['It could not be placed. Add it by hand.'],
    })
  })
})
