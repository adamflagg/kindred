// Capture proof for family `state` (07b fix wave, commit A2): Summer empty lines the first
// re-inventory missed (unassigned list, bunk swap). Written on the unmigrated code. Mocks follow
// components/UnassignedCampers.test.tsx.
import { DndContext } from '@dnd-kit/core'
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import BunkSwapModal from '../../components/BunkSwapModal'
import UnassignedCampers from '../../components/UnassignedCampers'
import { CurrentYearContext } from '../../hooks/useCurrentYear'
import { YEAR_CONTEXT } from '../../test/captureStateHarness'
import type { BunkWithCampers } from '../../types/app-types'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks', () => ({
  useBunkRequestsFromContext: () => ({ data: {}, requestStatus: {} }),
  useBunkRequestContext: () => ({ getSatisfiedRequestInfo: () => null }),
  useCamperHistoryContext: () => ({ getLastYearHistory: () => null }),
}))

const SOURCE = {
  id: 'g9',
  cm_id: 1001,
  name: 'G-9',
  gender: 'F',
  is_active: true,
  sort_order: 0,
  year: 2026,
  created: '2026-01-01T00:00:00Z',
  updated: '2026-01-01T00:00:00Z',
  collectionId: 'bunks',
  collectionName: 'bunks',
  campers: [],
  occupancy: 0,
  utilization: 0,
} as unknown as BunkWithCampers

describe('state capture (07b residue): summer lines', () => {
  it('UnassignedCampers all assigned is unchanged', () => {
    render(
      <CurrentYearContext value={YEAR_CONTEXT}>
        <DndContext>
          <UnassignedCampers campers={[]} />
        </DndContext>
      </CurrentYearContext>
    )
    expectFixture(
      'state',
      'unassigned-campers-all-assigned',
      normalisedOuterHtml(screen.getByText('All campers are assigned! 🎉'))
    )
  })

  it('BunkSwapModal no eligible bunks is unchanged', () => {
    render(
      <BunkSwapModal source={SOURCE} allBunks={[SOURCE]} onCancel={vi.fn()} onConfirm={vi.fn()} />
    )
    expectFixture(
      'state',
      'bunk-swap-modal-no-eligible',
      normalisedOuterHtml(screen.getByText('No eligible bunks in this session'))
    )
  })
})
