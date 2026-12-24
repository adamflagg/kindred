/**
 * A click on a point opens that point's list. Recharts runs for real here: it hands an `activeDot` object's click
 * handler the object itself, not the point, which a mocked Recharts hid. Only the size is given, as jsdom has none.
 */
import { fireEvent, render } from '@testing-library/react'
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { RetentionRateLineChart } from './RetentionRateLineChart'
import type { RetentionRateBarItem } from '../../types/metrics'

vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactNode }) => (
    <div>
      {Children.map(children, (c) =>
        isValidElement(c)
          ? cloneElement(c as ReactElement<{ width?: number; height?: number }>, {
              width: 640,
              height: 250,
            })
          : c
      )}
    </div>
  ),
}))

const DATA: RetentionRateBarItem[] = [
  { name: '5', retentionRate: 0.75, baseCount: 80, returnedCount: 60, id: 5 },
  { name: '3', retentionRate: 0.65, baseCount: 100, returnedCount: 65, id: 3 },
  { name: '8', retentionRate: 0.55, baseCount: 60, returnedCount: 33, id: 8 },
]

/** Moves the mouse onto the nth point, left to right, and returns the dot now under it. */
async function pointUnderMouse(container: HTMLElement, n: number): Promise<Element> {
  const dot = container.querySelectorAll('.recharts-line-dots circle')[n]
  const chart = container.querySelector('.recharts-wrapper')
  if (!dot || !chart) throw new Error('no such point')
  fireEvent.mouseMove(chart, {
    clientX: Number(dot.getAttribute('cx')),
    clientY: Number(dot.getAttribute('cy')),
  })
  return vi.waitFor(() => {
    const active = container.querySelector('.recharts-active-dot circle')
    if (active?.getAttribute('cx') !== dot.getAttribute('cx')) throw new Error('not on it yet')
    return active
  })
}

describe('a click on a point of RetentionRateLineChart', () => {
  it.each([
    [0, '3'],
    [2, '8'],
  ])('opens the list of the point under the mouse (point %i)', async (n, name) => {
    const onDotClick = vi.fn()
    const { container } = render(
      <RetentionRateLineChart data={DATA} title="Retention by Grade" onDotClick={onDotClick} />
    )
    const point = await pointUnderMouse(container, n)
    expect(point).toHaveStyle({ cursor: 'pointer' })
    fireEvent.click(point)
    expect(onDotClick).toHaveBeenCalledExactlyOnceWith(DATA.find((d) => d.name === name))
  })

  it('keeps its line and rates when the page draws again, as opening and closing a list does', async () => {
    const chart = () => (
      <RetentionRateLineChart
        data={DATA.map((d) => ({ ...d }))}
        title="Retention by Grade"
        onDotClick={() => undefined}
      />
    )
    const { container, rerender } = render(chart())
    const rates = () =>
      [...container.querySelectorAll('.recharts-label-list text')].map((t) => t.textContent)
    // Recharts writes the rates once the line has finished drawing itself
    await vi.waitFor(() => expect(rates()).toEqual(['65.0%', '75.0%', '55.0%']), { timeout: 4000 })
    rerender(chart())
    expect(rates()).toEqual(['65.0%', '75.0%', '55.0%'])
  })

  it('has no pointer on a chart that opens nothing', async () => {
    const { container } = render(<RetentionRateLineChart data={DATA} title="Retention by Grade" />)
    expect(await pointUnderMouse(container, 1)).not.toHaveStyle({ cursor: 'pointer' })
  })
})
