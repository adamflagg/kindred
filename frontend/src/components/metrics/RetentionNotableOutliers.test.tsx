import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { OutlierSection } from './RetentionNotableOutliers'
import type { RetentionOutlier } from '../../utils/retentionTransforms'

const outliers = [
  {
    name: 'Springfield',
    retentionRate: 0.583,
    baseCount: 1350,
    returnedCount: 787,
    deviation: 12,
    impact: 162,
  },
  {
    name: 'Shelbyville',
    retentionRate: 0.323,
    baseCount: 31,
    returnedCount: 10,
    deviation: -14,
    impact: 4.3,
  },
] as RetentionOutlier[]

const show = () => render(<OutlierSection outliers={outliers} max={5} overallRate={0.4634} />)

describe('OutlierSection number format', () => {
  it('writes each rate to one decimal and the counts with separators', () => {
    show()
    expect(screen.getByText('58.3%')).toBeInTheDocument()
    expect(screen.getByText('32.3%')).toBeInTheDocument()
    expect(screen.getByText('787 of 1,350 returned')).toBeInTheDocument()
  })
})

// The box compares a place with the overall rate; its chart, beside it, shows the change from last year. It read
// "Notable Changes" with a green arrow up over a place whose bar said it fell (release check, 2026-12-23).
describe('OutlierSection is a comparison with the overall rate, not a change', () => {
  it('says so in its title and names the rate it compares with', () => {
    show()
    expect(
      screen.getByRole('heading', { name: 'Well above or below the overall rate' })
    ).toBeInTheDocument()
    expect(
      screen.getByText('The overall rate is 46%. This is not a change from last year.')
    ).toBeInTheDocument()
  })

  it('writes how far a place stands from it in words', () => {
    show()
    expect(screen.getByText('12 points above')).toBeInTheDocument()
    expect(screen.getByText('14 points below')).toBeInTheDocument()
  })

  it('draws no arrow, and above and below in one colour', () => {
    const { container } = show()
    expect(container.querySelector('svg')).toBeNull()
    expect(screen.getByText('12 points above').className).toBe(
      screen.getByText('14 points below').className
    )
    expect(container.innerHTML).not.toMatch(/forest|green|emerald|red-/)
  })
})
