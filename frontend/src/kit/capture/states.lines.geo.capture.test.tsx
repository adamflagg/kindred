// Capture proof for family `state` (07b, commit A): the geo admin page, reference list and dialogs.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

interface GeoQuery {
  data: unknown
  isLoading: boolean
  isError: boolean
}
const geo = vi.hoisted((): { gaps: GeoQuery; canon: GeoQuery } => ({
  gaps: { data: undefined, isLoading: false, isError: false },
  canon: { data: undefined, isLoading: false, isError: false },
}))
vi.mock('../../hooks/useGeoSavedNames', () => ({ useSavedNames: () => ({ data: [] }) }))
vi.mock('../../hooks/useGeoData', () => ({
  useGeoGaps: () => geo.gaps,
  useAllCanonicals: () => geo.canon,
  useGeoOverrides: () => ({ data: [], isLoading: false }),
  useCreateOverride: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteOverride: () => ({ mutate: vi.fn(), isPending: false }),
  useCanonicalSearch: () => ({ data: null, isLoading: false }),
  useCanonicalSources: () => ({ data: null, isLoading: false }),
  useBatchResolveCoords: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useMergeCanonical: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useApproveSuggested: () => ({ mutate: vi.fn(), isPending: false }),
  useRejectSuggested: () => ({ mutate: vi.fn(), isPending: false }),
  useGeoPagePrefetch: vi.fn(),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

import { CanonicalReferenceList } from '../../components/admin/geo/CanonicalReferenceList'
import { GeoManagementPage } from '../../components/admin/geo/GeoManagementPage'
import { MergeDialog } from '../../components/admin/geo/MergeDialog'
import { ResolveDialog } from '../../components/admin/geo/ResolveDialog'

const ENTRIES = {
  results: [
    {
      canonical_name: 'Riverside Elementary',
      city: 'Riverside',
      state: 'CA',
      country: 'US',
      source: 'confirmed',
      camper_count: 10,
    },
  ],
}

beforeEach(() => {
  geo.gaps = { data: undefined, isLoading: false, isError: false }
  geo.canon = { data: undefined, isLoading: false, isError: false }
})

function tree(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/manage/geo/cities']}>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

const listProps = {
  category: 'school' as const,
  year: 2025,
  onReassignSource: vi.fn(),
  onApprove: vi.fn(),
  onReject: vi.fn(),
  onMerge: vi.fn(),
  approvePending: false,
  rejectPending: false,
}

describe('state capture: geo lines', () => {
  it('GeoManagementPage gaps loading', () => {
    geo.gaps = { data: undefined, isLoading: true, isError: false }
    tree(<GeoManagementPage />)
    expectFixture(
      'state',
      'geo-management-page-gaps-loading',
      normalisedOuterHtml(screen.getByText('Loading gaps...'))
    )
  })
  it('GeoManagementPage gaps failed', () => {
    geo.gaps = { data: undefined, isLoading: false, isError: true }
    tree(<GeoManagementPage />)
    expectFixture(
      'state',
      'geo-management-page-gaps-failed',
      normalisedOuterHtml(screen.getByText('Failed to load gap data'))
    )
  })
  it('CanonicalReferenceList loading', () => {
    geo.canon = { data: undefined, isLoading: true, isError: false }
    tree(<CanonicalReferenceList {...listProps} />)
    expectFixture(
      'state',
      'canonical-reference-list-loading',
      normalisedOuterHtml(screen.getByText('Loading entries...'))
    )
  })
  it('CanonicalReferenceList failed', () => {
    geo.canon = { data: undefined, isLoading: false, isError: true }
    tree(<CanonicalReferenceList {...listProps} />)
    expectFixture(
      'state',
      'canonical-reference-list-failed',
      normalisedOuterHtml(screen.getByText('Failed to load entries').parentElement as Element)
    )
  })
  it('CanonicalReferenceList none', () => {
    geo.canon = { data: { results: [] }, isLoading: false, isError: false }
    tree(<CanonicalReferenceList {...listProps} />)
    expectFixture(
      'state',
      'canonical-reference-list-none',
      normalisedOuterHtml(screen.getByText('No entries for this category').parentElement as Element)
    )
  })
  it('CanonicalReferenceList no results', () => {
    geo.canon = { data: ENTRIES, isLoading: false, isError: false }
    tree(<CanonicalReferenceList {...listProps} />)
    fireEvent.change(screen.getByPlaceholderText('Search entries...'), {
      target: { value: 'zzzzzz' },
    })
    expectFixture(
      'state',
      'canonical-reference-list-no-results',
      normalisedOuterHtml(screen.getByText('No results found').parentElement as Element)
    )
  })
  it('MergeDialog no match', () => {
    geo.canon = { data: ENTRIES, isLoading: false, isError: false }
    tree(
      <MergeDialog
        open
        onClose={vi.fn()}
        sourceCanonical="Oak Valley Middle"
        category="school"
        year={2025}
      />
    )
    fireEvent.change(screen.getByPlaceholderText('Search canonicals...'), {
      target: { value: 'zzzzzz' },
    })
    expectFixture(
      'state',
      'merge-dialog-no-match',
      normalisedOuterHtml(screen.getByText('No matching entries found.'))
    )
  })
  it('ResolveDialog no match', () => {
    geo.canon = { data: ENTRIES, isLoading: false, isError: false }
    tree(
      <ResolveDialog
        open
        onClose={vi.fn()}
        gapName="Hillcrest High"
        gapType="non_canonical_grouped"
        category="school"
        year={2025}
      />
    )
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'zzzzzz' } })
    expectFixture(
      'state',
      'resolve-dialog-no-match',
      normalisedOuterHtml(screen.getByText('No matching entries found.'))
    )
  })
  // Scan follow-up (#3582): fixtures generated on the unmigrated base tree, asserted at head.
  it('MergeDialog search all, too short', () => {
    geo.canon = { data: ENTRIES, isLoading: false, isError: false }
    tree(
      <MergeDialog
        open
        onClose={vi.fn()}
        sourceCanonical="Oak Valley Middle"
        category="school"
        year={2025}
      />
    )
    fireEvent.click(screen.getByLabelText('Search all'))
    fireEvent.change(screen.getByPlaceholderText('Search canonicals...'), {
      target: { value: 'ab' },
    })
    expectFixture(
      'state',
      'merge-dialog-search-all-too-short',
      normalisedOuterHtml(screen.getByText('Type 3+ characters to search all entries.'))
    )
  })
  it('ResolveDialog search all, too short', () => {
    geo.canon = { data: ENTRIES, isLoading: false, isError: false }
    tree(
      <ResolveDialog
        open
        onClose={vi.fn()}
        gapName="Hillcrest High"
        gapType="non_canonical_grouped"
        category="school"
        year={2025}
      />
    )
    fireEvent.click(screen.getByLabelText('Search all'))
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'ab' } })
    expectFixture(
      'state',
      'resolve-dialog-search-all-too-short',
      normalisedOuterHtml(screen.getByText('Type 3+ characters to search all entries.'))
    )
  })
})
