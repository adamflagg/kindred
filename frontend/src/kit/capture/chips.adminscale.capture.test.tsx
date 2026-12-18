// Capture proof for family `chip` (03c, commit A): admin scale chips (impact badge, "?" token).
import { render } from '@testing-library/react'
import { describe, it } from 'vitest'

import { ImpactBadge } from '../../components/admin/ConfigInputs'
import { ScaleGuideSidebar } from '../../components/admin/ScaleGuideSidebar'
import { SCALE_DEFINITIONS, type ScaleType } from '../../utils/scaleContext'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

describe('chip capture 03c: admin scale', () => {
  it('components/admin/ConfigInputs.tsx:247 every level of every scale type', () => {
    const types = Object.keys(SCALE_DEFINITIONS) as ScaleType[]
    const { container } = render(
      <div>
        {types.flatMap((type) => {
          const scale = SCALE_DEFINITIONS[type]
          return scale.levels.map((level) => (
            <div key={`${type}-${level.label}`} data-scale={type}>
              <ImpactBadge
                scaleType={type}
                value={scale.min + level.threshold * (scale.max - scale.min)}
              />
            </div>
          ))
        })}
      </div>
    )
    expectFixture('chip', 'impact-badge-every-level', normalisedHtml(container))
  })

  it('components/admin/ScaleGuideSidebar.tsx:158 "?" token', () => {
    localStorage.setItem('scaleGuideOpen', 'true')
    const { container } = render(<ScaleGuideSidebar activeCategory="solver" />)
    expectFixture('chip', 'scale-guide-sidebar-open', normalisedHtml(container))
  })
})
