// Commit A for plan 06 (toolbars): the velocity controls card (plain and split by gender) and the geo layer row,
// pinned on the unmigrated code. Props follow VelocityControls.test.tsx and GeoLayerToggles.test.tsx.
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { VelocityControls } from '../../components/velocity/VelocityControls'
import { GeoLayerToggles } from '../../components/metrics/geo/GeoLayerToggles'
import type { GeoCategoryExtended } from '../../components/metrics/geo/geoCategory'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'

const velocityProps = {
  priorYearOptions: [2025, 2024, 2023],
  selectedPriorYears: [] as number[],
  splitByGender: false,
  onTogglePriorYear: vi.fn(),
  onToggleGender: vi.fn(),
}

describe('plan 06 capture: analytics toolbars', () => {
  it('velocity-controls and velocity-controls-split', () => {
    const plain = render(<VelocityControls {...velocityProps} />)
    expectFixture(
      'toolbar',
      'velocity-controls',
      outer(need(plain.container.firstElementChild, 'velocity controls'))
    )
    plain.unmount()
    const split = render(
      <VelocityControls {...velocityProps} splitByGender selectedPriorYears={[2025]} />
    )
    expectFixture(
      'toolbar',
      'velocity-controls-split',
      outer(need(split.container.firstElementChild, 'split velocity controls'))
    )
  })

  it('geo-layer-toggles', () => {
    const view = render(
      <GeoLayerToggles
        activeLayers={new Set<GeoCategoryExtended>(['city', 'school', 'synagogue', 'region'])}
        onToggleLayer={vi.fn()}
        counts={{ city: 42, school: 38, synagogue: 15, region: 9 }}
        showRegions
        onToggleRegions={vi.fn()}
      />
    )
    expectFixture(
      'toolbar',
      'geo-layer-toggles',
      outer(need(view.container.firstElementChild, 'geo toggles'))
    )
  })
})
