import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { standardChip } from '../../utils/settingStandard'
import { ScaleGuideSidebar } from './ScaleGuideSidebar'

describe('ScaleGuideSidebar', () => {
  it('explains the words of the chips beside the settings', () => {
    localStorage.setItem('scaleGuideOpen', 'true')
    render(<ScaleGuideSidebar />)
    for (const value of [0, 1, 2]) {
      const word = standardChip(value, 1).label.replace(' (1)', '')
      expect(screen.getByText(word)).toBeInTheDocument()
    }
  })

  it('gives what a request is worth, the measure for every penalty', () => {
    localStorage.setItem('scaleGuideOpen', 'true')
    render(<ScaleGuideSidebar />)
    expect(screen.getByText('A request at 1x')).toBeInTheDocument()
    expect(screen.getByText('First wish').nextSibling).toHaveTextContent('400')
    expect(screen.getByText('Second wish').nextSibling).toHaveTextContent('200')
    expect(screen.getByText('Each later one').nextSibling).toHaveTextContent('40')
  })
})
