/** Geo Data's three lists: each says it failed with a way to ask again, and keeps what it shows when a refresh fails. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const idle = () => ({
  data: undefined as unknown,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
})
const geo = vi.hoisted(() => ({}) as Record<'gaps' | 'canon' | 'saved', ReturnType<typeof idle>>)
vi.mock('../../../hooks/useGeoSavedNames', () => ({
  useSavedNames: () => geo.saved,
  useUndoSavedName: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('../../../hooks/useGeoData', () => ({
  useGeoGaps: () => geo.gaps,
  useAllCanonicals: () => geo.canon,
  useCanonicalSources: () => ({ data: null, isLoading: false }),
  useBatchResolveCoords: () => ({ mutate: vi.fn(), isPending: false }),
  useApproveSuggested: () => ({ mutate: vi.fn(), isPending: false }),
  useRejectSuggested: () => ({ mutate: vi.fn(), isPending: false }),
  useGeoPagePrefetch: vi.fn(),
}))
vi.mock('./ResolveDialog', () => ({ ResolveDialog: () => null }))
vi.mock('./MergeDialog', () => ({ MergeDialog: () => null }))
vi.mock('../../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

import { GeoManagementPage } from './GeoManagementPage'

const LOADED = {
  gaps: {
    total_gaps: 1,
    non_canonical_grouped: [],
    non_canonical_ungrouped: [],
    canonical_no_coords: [{ name: 'Riverside', count: 1 }],
  },
  canon: {
    results: [
      {
        canonical_name: 'Riverside',
        city: 'Riverside',
        state: 'CA',
        country: 'US',
        source: 'confirmed',
        camper_count: 10,
      },
    ],
  },
  saved: [
    {
      id: 'o1',
      name: 'Riversid',
      becomes: 'Riverside',
      kind: 'merge',
      year: 2025,
      saved_at: '2025-03-01 20:00:00.000Z',
      saved_by: 'Emma Johnson',
      changes: [],
    },
  ],
}
const SHOWS = {
  gaps: 'section-add-coords',
  canon: 'Canonical Entries',
  saved: 'section-saved-names',
}

beforeEach(() => {
  geo.gaps = { ...idle(), data: LOADED.gaps }
  geo.canon = { ...idle(), data: LOADED.canon }
  geo.saved = { ...idle(), data: LOADED.saved }
})

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/manage/geo/cities']}>
        <GeoManagementPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe.each([
  ['gaps', 'Failed to load gap data'],
  ['canon', 'Failed to load entries'],
  ['saved', 'Saved name changes didn’t load'],
] as const)('%s', (read, failed) => {
  const tryAgain = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(geo[read].refetch).toHaveBeenCalledTimes(1)
  }

  it('says it failed to load, with Try again', () => {
    geo[read] = { ...idle(), isError: true }
    show()
    expect(screen.getByText(failed)).toBeInTheDocument()
    tryAgain()
  })

  it('keeps its list under one line when a later refresh fails', () => {
    geo[read] = { ...geo[read], isError: true }
    show()
    expect(screen.queryByText(failed)).toBeNull()
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    const shown = SHOWS[read]
    expect(screen.queryByTestId(shown) ?? screen.queryByText(shown)).not.toBeNull()
    tryAgain()
  })
})

it.each([
  ['failed', { isError: true }],
  ['is loading', { isLoading: true }],
])('counts no gaps while the read %s, never 0', (_state, read) => {
  geo.gaps = { ...idle(), ...read }
  show()
  expect(screen.getByTestId('stat-unresolved')).toHaveTextContent('—')
  expect(screen.getByTestId('stat-missing-coords')).toHaveTextContent('—')
  expect(screen.queryByText(/gaps? remaining/)).not.toBeInTheDocument()
})
