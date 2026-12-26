/**
 * What a save on Geographic Data does to the rest of the app: every geo read is asked again, a refused save says so,
 * and a rename says when Analytics follows.
 */
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import toast from '../kit/toast'
import { queryKeys } from '../utils/queryKeys'
import {
  useApproveSuggested,
  useBatchResolveCoords,
  useCreateOverride,
  useDeleteOverride,
  useMergeCanonical,
  useRejectSuggested,
  useUpdateOverride,
} from './useGeoData'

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
  'a removed row': saving(useDeleteOverride, 'ov1'),
  'auto-fill': saving(useAutoFill, undefined),
  'a merge': saving(useMerge, { canonicalName: 'Oakwod', target: 'Oakwood Academy' }),
  'an approval': saving(useApprove, { canonicalName: 'Oakwood Academy' }),
  'a rejection': saving(useReject, { canonicalName: 'Oakwood Academy' }),
}

/** Reads another page, tab or checkbox may be holding: none is on screen here. */
const HELD = {
  "the map's spots": queryKeys.geoOverrideCoords(2026),
  "next season's map": queryKeys.geoOverrideCoords(2027),
  'the list behind Search all': queryKeys.geoAllCanonicals('school', 2026, false),
  'the in-use list': queryKeys.geoAllCanonicals('school', 2026, true),
  'the spellings under a name': queryKeys.geoSources('school', 'Oakwood Academy', 2026),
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
