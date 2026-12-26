// Kit capture 02a (tiles): GeoManagementPage's stat toggles, under the page test's hook mocks.
// Fixtures generated on the unmigrated code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { GeoManagementPage } from '../../components/admin/geo/GeoManagementPage'
import { useGeoGaps } from '../../hooks/useGeoData'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

// Mock hooks
const mockApproveMutate = vi.fn()
const mockRejectMutate = vi.fn()
vi.mock('../../hooks/useGeoSavedNames', () => ({ useSavedNames: () => ({ data: [] }) }))
vi.mock('../../hooks/useGeoData', () => ({
  useGeoGaps: vi.fn(() => ({
    data: {
      canonical_no_coords: [{ name: 'Nowhere City', count: 2, percentage: 5, source_count: 1 }],
      non_canonical_grouped: [
        { name: 'Test', count: 5, percentage: 10, source_count: 1, state_distribution: {} },
      ],
      non_canonical_ungrouped: [
        { name: 'Other', count: 3, percentage: 6, source_count: 1, state_distribution: {} },
      ],
      total_gaps: 4,
    },
    isLoading: false,
  })),
  useAllCanonicals: vi.fn(() => ({
    data: {
      results: [
        {
          canonical_name: 'Riverside Elementary',
          city: 'Riverside',
          state: 'CA',
          country: 'US',
          source: 'confirmed',
          camper_count: 10,
        },
        {
          canonical_name: 'Oak Valley Middle',
          city: 'Oak Valley',
          state: 'CA',
          country: 'US',
          source: 'suggested',
          camper_count: 5,
        },
      ],
    },
    isLoading: false,
  })),
  useGeoOverrides: vi.fn(() => ({ data: [], isLoading: false })),
  useCreateOverride: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useDeleteOverride: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useCanonicalSearch: vi.fn(() => ({ data: null, isLoading: false })),
  useCanonicalSources: vi.fn(() => ({ data: null, isLoading: false })),
  useBatchResolveCoords: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useMergeCanonical: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useApproveSuggested: vi.fn(() => ({ mutate: mockApproveMutate, isPending: false })),
  useRejectSuggested: vi.fn(() => ({ mutate: mockRejectMutate, isPending: false })),
  useGeoPagePrefetch: vi.fn(),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: vi.fn(() => 2025),
}))

function statTiles(): Element {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/manage/geo/cities']}>
        <GeoManagementPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const grid = screen.getByTestId('stat-unresolved').parentElement
  if (!grid) throw new Error('stat tiles not found')
  return grid
}

describe('geo admin capture', () => {
  it('geo-admin-alert', () => {
    expectFixture('tile', 'geo-admin-alert', normalisedOuterHtml(statTiles()))
  })

  it('geo-admin-calm', () => {
    vi.mocked(useGeoGaps).mockReturnValue({
      data: {
        canonical_no_coords: [],
        non_canonical_grouped: [],
        non_canonical_ungrouped: [],
        total_gaps: 0,
      },
      isLoading: false,
    } as unknown as ReturnType<typeof useGeoGaps>)
    expectFixture('tile', 'geo-admin-calm', normalisedOuterHtml(statTiles()))
  })
})
