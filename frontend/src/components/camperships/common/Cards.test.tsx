import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { AidMeter, AidShareBar } from './Cards'

describe('AidMeter and AidShareBar', () => {
  it('lays rounds end to end in their own shades, with amber stripes past 100%', () => {
    render(
      <AidMeter
        title="Camp & Quest: 98% committed"
        segments={[
          { tone: 'r1', left: 0, width: 60 },
          { tone: 'r2', left: 60, width: 40 },
          { tone: 'over', left: 70, width: 30 },
        ]}
      />
    )
    const meter = screen.getByTitle('Camp & Quest: 98% committed')
    expect(meter.querySelectorAll('i')).toHaveLength(3)
    expect(meter.querySelectorAll('i')[1]).toHaveStyle({ left: '60%', width: '40%' })
    expect(meter.querySelectorAll('i')[2]?.className).toMatch(/repeating-linear-gradient/)
  })

  it('an empty meter is a bare track with its reason in the title', () => {
    render(<AidMeter title="no allocation yet" segments={[]} />)
    expect(screen.getByTitle('no allocation yet').querySelectorAll('i')).toHaveLength(0)
  })

  it('the shares bar grows one segment per part and fills each by what it committed', () => {
    render(
      <AidShareBar
        segments={[
          { key: 'a', grow: 87.5, fill: 20, over: 0, tone: 'p0', title: 'Camp & Quest' },
          { key: 'b', grow: 4.2, fill: 100, over: 25, tone: 'p1', title: 'TBM' },
        ]}
      />
    )
    const a = screen.getByTitle('Camp & Quest')
    expect(a).toHaveStyle({ flex: '87.5 1 0' })
    expect(a.querySelector('i')).toHaveStyle({ width: '20%' })
    expect(screen.getByTitle('TBM').querySelectorAll('i')).toHaveLength(2)
  })
})
