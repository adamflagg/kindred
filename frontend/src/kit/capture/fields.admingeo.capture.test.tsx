// Kit capture 09b (field): the Manage > Geo dialog fields. Same useGeoData mock as
// forms.admingeo.capture.test.tsx. The list search is ToolbarSearch (captured by plan 06).
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import { MergeDialog } from '../../components/admin/geo/MergeDialog'
import { ResolveDialog } from '../../components/admin/geo/ResolveDialog'
import { expectFixture } from './fixture'
import { fieldSites } from './fieldSites'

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

describe('field capture: admin geo', () => {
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
    expectFixture('field', 'merge-dialog-open', fieldSites(document.body))
  })

  it('ResolveDialog.manual', () => {
    render(
      <ResolveDialog
        open
        onClose={vi.fn()}
        gapName="Nowhere City"
        gapType="canonical_no_coords"
        category="school"
        year={2025}
      />
    )
    expectFixture('field', 'resolve-dialog-manual', fieldSites(document.body))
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
    expectFixture('field', 'resolve-dialog-open', fieldSites(document.body))
  })

  it('ResolveDialog.create', async () => {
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
    await userEvent.click(screen.getByRole('button', { name: /Create new/ }))
    expectFixture('field', 'resolve-dialog-create', fieldSites(document.body))
  })
})
