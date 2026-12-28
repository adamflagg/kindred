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

describe('OutlierSection number format', () => {
  it('writes each rate to one decimal and the counts with separators', () => {
    render(<OutlierSection outliers={outliers} max={5} />)
    expect(screen.getByText('58.3%')).toBeInTheDocument()
    expect(screen.getByText('32.3%')).toBeInTheDocument()
    expect(screen.getByText('787 of 1,350 returned')).toBeInTheDocument()
  })

  it('writes the deviation as a signed percentage with a true minus', () => {
    render(<OutlierSection outliers={outliers} max={5} />)
    expect(screen.getByText('+12.0%')).toBeInTheDocument()
    expect(screen.getByText('−14.0%')).toBeInTheDocument()
  })
})
