// Capture proof for family `chip` (03c, commit A): admin scale chips (impact badge, "?" token).
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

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
          // Mid-point of each level's band: `min + threshold * span` lands on a boundary and
          // float error can tip it into the next level (multiplier "Reduced" rendered "Normal").
          return scale.levels.map((level, i) => {
            const lower = i === 0 ? 0 : (scale.levels[i - 1]?.threshold ?? 0)
            const upper = i === scale.levels.length - 1 ? 1 : level.threshold
            return (
              <div key={`${type}-${level.label}`} data-scale={type}>
                <ImpactBadge
                  scaleType={type}
                  value={scale.min + ((lower + upper) / 2) * (scale.max - scale.min)}
                />
              </div>
            )
          })
        })}
      </div>
    )
    // One badge per level, labelled with that level (guards against a value tipping a level over).
    for (const type of types) {
      const labels = Array.from(container.querySelectorAll(`[data-scale="${type}"]`)).map((el) =>
        el.textContent?.trim()
      )
      SCALE_DEFINITIONS[type].levels.forEach((level, i) => {
        expect(labels[i]).toContain(level.label)
      })
    }
    expectFixture('chip', 'impact-badge-every-level', normalisedHtml(container))
  })

  it('components/admin/ScaleGuideSidebar.tsx:158 "?" token', () => {
    localStorage.setItem('scaleGuideOpen', 'true')
    const { container } = render(<ScaleGuideSidebar activeCategory="solver" />)
    expectFixture('chip', 'scale-guide-sidebar-open', normalisedHtml(container))
  })
})
