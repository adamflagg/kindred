// Kit capture 09a (checkbox): the three checkbox-lodge boxes in Manage > Geo. One useGeoData mock
// serves all three; it merges the mocks of the page, MergeDialog and ResolveDialog tests.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { GeoManagementPage } from '../../components/admin/geo/GeoManagementPage'
import { MergeDialog } from '../../components/admin/geo/MergeDialog'
import { ResolveDialog } from '../../components/admin/geo/ResolveDialog'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'

const CANONICALS = vi.hoisted(() => ({
  data: {
    results: [
      {
        canonical_name: 'Riverside Elementary',
        city: 'Riverside',
        state: 'CA',
        country: 'US',
        source: 'confirmed',
        has_coords: true,
        camper_count: 10,
      },
      {
        canonical_name: 'Oak Valley Middle',
        city: 'Oak Valley',
        state: 'CA',
        country: 'US',
        source: 'suggested',
        has_coords: true,
        camper_count: 5,
      },
    ],
  },
  isLoading: false,
}))
const GAPS = vi.hoisted(() => ({
  data: {
    canonical_no_coords: [
      { name: 'Nowhere City', count: 2, percentage: 5, source_count: 1, state_distribution: {} },
    ],
    non_canonical_grouped: [
      { name: 'Test', count: 5, percentage: 10, source_count: 1, state_distribution: {} },
    ],
    non_canonical_ungrouped: [
      { name: 'Other', count: 3, percentage: 6, source_count: 1, state_distribution: {} },
    ],
    matched: 2,
    total_gaps: 4,
  },
  isLoading: false,
}))
const MUTATION = vi.hoisted(() => ({ mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false }))
const EMPTY = vi.hoisted(() => ({ data: null, isLoading: false }))
const LIST = vi.hoisted(() => ({ data: [], isLoading: false }))

vi.mock('../../hooks/useGeoSavedNames', () => ({ useSavedNames: () => ({ data: [] }) }))
vi.mock('../../hooks/useGeoData', () => ({
  useGeoGaps: () => GAPS,
  useAllCanonicals: () => CANONICALS,
  useGeoOverrides: () => LIST,
  useCreateOverride: () => MUTATION,
  useCanonicalSearch: () => EMPTY,
  useCanonicalSources: () => EMPTY,
  useBatchResolveCoords: () => MUTATION,
  useMergeCanonical: () => MUTATION,
  useApproveSuggested: () => MUTATION,
  useRejectSuggested: () => MUTATION,
  useGeoPagePrefetch: vi.fn(),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

describe('checkbox capture: admin geo', () => {
  it('GeoManagementPage.footer', () => {
    const { container } = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/manage/geo/cities']}>
          <GeoManagementPage />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const footer = container.querySelector('input[aria-label="Active enrollees only"]')
    if (!footer) throw new Error('footer box not found')
    expectFixture('checkbox', 'geo-management-page-footer', boxSites(footer.parentElement!))
  })

  it('MergeDialog.open', () => {
    render(
      <MergeDialog
        open
        onClose={vi.fn()}
        sourceCanonical="Riverside Elementary"
        category="school"
        year={2025}
      />
    )
    expectFixture('checkbox', 'merge-dialog-open', boxSites(document.body))
  })

  it('ResolveDialog.open', () => {
    render(
      <ResolveDialog
        open
        onClose={vi.fn()}
        gapName="Hillcrest High"
        gapType="non_canonical_grouped"
        category="school"
        year={2025}
      />
    )
    expectFixture('checkbox', 'resolve-dialog-open', boxSites(document.body))
  })
})
