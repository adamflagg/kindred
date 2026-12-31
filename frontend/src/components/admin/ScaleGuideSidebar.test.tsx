import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SCALE_DEFINITIONS } from '../../utils/scaleContext'
import { ScaleGuideSidebar } from './ScaleGuideSidebar'

describe('ScaleGuideSidebar', () => {
  it('names the multiplier levels with the words of the chips beside the settings', () => {
    localStorage.setItem('scaleGuideOpen', 'true')
    render(<ScaleGuideSidebar activeCategory="solver" />)
    expect(screen.getByText('0.5-3x')).toBeInTheDocument()
    for (const { label } of SCALE_DEFINITIONS.multiplier.levels) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })
})
