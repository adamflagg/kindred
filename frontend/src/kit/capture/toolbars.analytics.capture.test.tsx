// Commit A for plan 06 (toolbars): the geo layer row, pinned on the unmigrated code.
// Props follow GeoLayerToggles.test.tsx.
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { GeoLayerToggles } from '../../components/metrics/geo/GeoLayerToggles'
import type { GeoCategory } from '../../components/metrics/geo/geoCategory'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'

describe('plan 06 capture: analytics toolbars', () => {
  it('geo-layer-toggles', () => {
    const view = render(
      <GeoLayerToggles
        activeLayers={new Set<GeoCategory>(['city', 'school', 'synagogue'])}
        onToggleLayer={vi.fn()}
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
