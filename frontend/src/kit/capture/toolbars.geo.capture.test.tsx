// Commit A for plan 06 (toolbars): the geo admin footer bar and the canonical list search (empty, then typed so the
// glyph swaps), pinned on the unmigrated code. Mocks follow tabs.geo.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { CanonicalReferenceList } from '../../components/admin/geo/CanonicalReferenceList'
import { GeoManagementPage } from '../../components/admin/geo/GeoManagementPage'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'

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

describe('plan 06 capture: geo admin toolbars', () => {
  it('geo-footer', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/manage/geo/cities']}>
          <GeoManagementPage />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const box = screen.getByLabelText('Active enrollees only')
    expectFixture(
      'toolbar',
      'geo-footer',
      outer(need(box.closest('[class~="border-t"]'), 'geo footer'))
    )
  })

  it('canonical-search and canonical-search-typed', () => {
    render(<CanonicalReferenceList category="school" year={2025} onReassignSource={vi.fn()} />)
    const search = screen.getByPlaceholderText('Search entries...')
    expectFixture(
      'toolbar',
      'canonical-search',
      outer(need(search.parentElement, 'canonical search'))
    )
    fireEvent.change(search, { target: { value: 'Oak' } })
    expectFixture(
      'toolbar',
      'canonical-search-typed',
      outer(
        need(screen.getByPlaceholderText('Search entries...').parentElement, 'canonical search')
      )
    )
  })
})
