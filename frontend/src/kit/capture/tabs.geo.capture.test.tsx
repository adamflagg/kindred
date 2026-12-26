// Commit A for plan 01, Geo admin group: the category tabs and the canonical sort switch, pinned on the unmigrated
// code. Mocks follow admin/geo/__tests__/GeoManagementPage.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { CanonicalReferenceList } from '../../components/admin/geo/CanonicalReferenceList'
import { GeoManagementPage } from '../../components/admin/geo/GeoManagementPage'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useGeoSavedNames', () => ({ useSavedNames: () => ({ data: [] }) }))
vi.mock('../../hooks/useGeoData', () => ({
  useGeoGaps: vi.fn(() => ({
    data: {
      canonical_no_coords: [{ name: 'Nowhere City', count: 2, percentage: 5, source_count: 1 }],
      non_canonical_grouped: [],
      non_canonical_ungrouped: [],
      total_gaps: 1,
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
  useApproveSuggested: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useRejectSuggested: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useGeoPagePrefetch: vi.fn(),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: vi.fn(() => 2025) }))

describe('plan 01 capture: Geo admin', () => {
  it('page-tabs: the category tabs on the cities route', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const view = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/manage/geo/cities']}>
          <GeoManagementPage />
        </MemoryRouter>
      </QueryClientProvider>
    )
    expectFixture(
      'page-tabs',
      'geo-management',
      normalisedOuterHtml(screen.getByTestId('category-tabs'))
    )
    view.unmount()
  })

  it('switch: the canonical sort toggle', () => {
    render(<CanonicalReferenceList category="school" year={2025} onReassignSource={vi.fn()} />)
    const popular = screen.getByRole('button', { name: 'Popular' })
    expect(popular).not.toBeNull()
    expectFixture('switch', 'canonical-sort', normalisedOuterHtml(popular.parentElement!))
  })
})
