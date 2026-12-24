// Capture proof for family `state` (07b fix wave, commit A2): a Summer empty line the first
// re-inventory missed (bunk swap). Written on the unmigrated code.
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import BunkSwapModal from '../../components/BunkSwapModal'
import type { BunkWithCampers } from '../../types/app-types'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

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
