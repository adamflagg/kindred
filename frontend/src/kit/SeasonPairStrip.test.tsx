import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SeasonPairStrip, type SeasonPairStripHandle } from './SeasonPairStrip'

const SEASONS = [
  { year: 2022 },
  { year: 2023 },
  { year: 2024, flagged: 3, title: '3 to link in 2024' },
  { year: 2025 },
  { year: 2026 },
  { year: 2027 },
]

function strip(left: number) {
  const onTurn = vi.fn()
  const onEdge = vi.fn()
  render(
    <SeasonPairStrip
      label="Seasons"
      seasons={SEASONS}
      left={left}
      onTurn={onTurn}
      onEdge={onEdge}
    />
  )
  return { onTurn, onEdge }
}

describe('SeasonPairStrip', () => {
  it('marks the two years on show, and only those', () => {
    strip(2025)
    const on = screen
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => b.textContent)
    expect(on).toEqual(['2025', '2026'])
  })

  it('turns the pair when an earlier year is clicked', async () => {
    const { onTurn, onEdge } = strip(2025)
    await userEvent.click(screen.getByRole('button', { name: '2023' }))
    expect(onTurn).toHaveBeenCalledWith(2023)
    expect(onEdge).not.toHaveBeenCalled()
  })

  it('turns to 2024 when the right page of 2023 | 2024 is clicked', async () => {
    const { onTurn } = strip(2023)
    await userEvent.click(screen.getByRole('button', { name: /^2024/ }))
    expect(onTurn).toHaveBeenCalledWith(2024)
  })

  it('reports the right edge, and turns nothing, on the newest season', async () => {
    const { onTurn, onEdge } = strip(2026)
    await userEvent.click(screen.getByRole('button', { name: '2027' }))
    expect(onEdge).toHaveBeenCalledWith('right')
    expect(onTurn).not.toHaveBeenCalled()
  })

  it('reports the left edge on the first season', async () => {
    const { onEdge } = strip(2022)
    await userEvent.click(screen.getByRole('button', { name: '2022' }))
    expect(onEdge).toHaveBeenCalledWith('left')
  })

  it('draws a flagged count with its title, and none for an unflagged year', () => {
    strip(2025)
    expect(screen.getByTitle('3 to link in 2024')).toHaveTextContent('20243')
    expect(screen.getByRole('button', { name: '2025' })).toBeInTheDocument()
  })

  it('nudges its white spread 5px toward the edge and back over 300ms', async () => {
    const animate = vi.fn()
    const original = HTMLElement.prototype.animate
    HTMLElement.prototype.animate = animate as never
    try {
      strip(2026)
      await userEvent.click(screen.getByRole('button', { name: '2027' }))
      expect(animate).toHaveBeenCalledTimes(1)
      const [frames, timing] = animate.mock.calls[0] as [
        Array<{ transform: string }>,
        { duration: number },
      ]
      expect(timing.duration).toBe(300)
      expect(frames.map((f) => f.transform).join('|')).toContain('5px')
    } finally {
      HTMLElement.prototype.animate = original
    }
  })

  describe('the nudge from outside, and none for someone who asked for no motion', () => {
    const original = HTMLElement.prototype.animate
    afterEach(() => {
      HTMLElement.prototype.animate = original
      vi.restoreAllMocks()
    })

    it('nudges through its handle, for a page whose arrow keys reach the same edge', () => {
      const animate = vi.fn()
      HTMLElement.prototype.animate = animate as never
      const ref = createRef<SeasonPairStripHandle>()
      render(
        <SeasonPairStrip
          ref={ref}
          label="Seasons"
          seasons={SEASONS}
          left={2022}
          onTurn={vi.fn()}
          onEdge={vi.fn()}
        />
      )
      ref.current?.nudge('left')
      expect(animate).toHaveBeenCalledTimes(1)
      const [frames] = animate.mock.calls[0] as [Array<{ transform: string }>]
      expect(frames.map((f) => f.transform).join('|')).toContain('-5px')
    })

    it('still says why at an edge, but does not move', async () => {
      const animate = vi.fn()
      HTMLElement.prototype.animate = animate as never
      vi.spyOn(window, 'matchMedia').mockImplementation(
        (query: string) => ({ matches: query.includes('reduced-motion') }) as MediaQueryList
      )
      const { onEdge } = strip(2026)
      await userEvent.click(screen.getByRole('button', { name: '2027' }))
      expect(onEdge).toHaveBeenCalledWith('right')
      expect(animate).not.toHaveBeenCalled()
    })
  })
})
