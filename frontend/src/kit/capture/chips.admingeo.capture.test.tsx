// Capture proof for family `chip` (03c, commit A): admin geo chips (count, location, source badges).
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { CanonicalReferenceList } from '../../components/admin/geo/CanonicalReferenceList'
import { MergeDialog } from '../../components/admin/geo/MergeDialog'
import { ResolveDialog } from '../../components/admin/geo/ResolveDialog'
import type { CanonicalEntry } from '../../services/geoService'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

const SOURCES = ['nces', 'pss', 'simplemaps', 'suggested', 'curated', 'manual', 'verified', 'other']
const entries: CanonicalEntry[] = SOURCES.map((source, i) => ({
  canonical_name: `Riverside ${source} School`,
  city: 'Oakland',
  state: 'CA',
  country: '',
  source,
  has_coords: true,
  camper_count: 20 - i,
}))

vi.mock('../../hooks/useGeoData', () => {
  const mutation = { mutateAsync: vi.fn().mockResolvedValue({}), isPending: false }
  return {
    useAllCanonicals: () => ({ data: { results: entries }, isLoading: false, isError: false }),
    useCanonicalSources: () => ({ data: null, isLoading: false }),
    useCreateOverride: () => mutation,
    useApproveSuggested: () => mutation,
    useMergeCanonical: () => mutation,
  }
})

describe('chip capture 03c: admin geo', () => {
  it('components/admin/geo/CanonicalReferenceList.tsx:89,:252,:264 count, location, source badges', () => {
    const { container } = render(
      <CanonicalReferenceList category="school" year={2026} onReassignSource={vi.fn()} />
    )
    expectFixture('chip', 'canonical-reference-list-sources', normalisedHtml(container))
  })

  it('components/admin/geo/MergeDialog.tsx:148 source badges', () => {
    render(
      <MergeDialog
        open
        onClose={vi.fn()}
        sourceCanonical="Riverside Elementary"
        category="school"
        year={2026}
      />
    )
    expectFixture('chip', 'merge-dialog-source-badges', normalisedHtml(document.body))
  })

  it('components/admin/geo/ResolveDialog.tsx:278 source badges', () => {
    render(
      <ResolveDialog
        open
        onClose={vi.fn()}
        gapName="Hillcrest High"
        gapType="non_canonical_grouped"
        category="school"
        year={2026}
      />
    )
    expectFixture('chip', 'resolve-dialog-source-badges', normalisedHtml(document.body))
  })
})
