import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { DivergingBar, FillMeter, RatioBar, SpendMeter, TrackBar } from './Bars'
import { DIVERGING_TONE, SPEND_ROUND_FILL, TRACK_TONE } from './chartLook'
import { STRIPES, TRACK } from '../kitStyles'

describe('TrackBar', () => {
  it('utilization draws today’s track and fill', () => {
    const { container } = render(<TrackBar variant="utilization" pct={42} tone="green" />)
    const track = container.firstElementChild as HTMLElement
    expect(track.className).toBe('bg-muted h-2 w-full rounded-full')
    const fill = track.firstElementChild as HTMLElement
    expect(fill.className).toBe(`h-2 rounded-full transition-all ${TRACK_TONE.green}`)
    expect(fill.getAttribute('style')).toBe('width: 42%; will-change: width;')
  })

  it('capacity draws today’s track and fill', () => {
    const { container } = render(<TrackBar variant="capacity" pct={30} tone="amber" />)
    const track = container.firstElementChild as HTMLElement
    expect(track.className).toBe('dark:bg-muted h-2 flex-1 overflow-hidden rounded bg-stone-200')
    const fill = track.firstElementChild as HTMLElement
    expect(fill.className).toBe(`h-full ${TRACK_TONE.amber}`)
    expect(fill.getAttribute('style')).toBe('width: 30%;')
  })

  it('share draws today’s track and fill', () => {
    const { container } = render(<TrackBar variant="share" pct={55} tone="primary" />)
    const track = container.firstElementChild as HTMLElement
    expect(track.className).toBe('bg-muted h-5 flex-1 overflow-hidden rounded')
    const fill = track.firstElementChild as HTMLElement
    expect(fill.className).toBe(`h-full rounded ${TRACK_TONE.primary}`)
    expect(fill.getAttribute('style')).toBe('width: 55%;')
  })

  it('progress draws today’s track and fill', () => {
    const { container } = render(
      <TrackBar variant="progress" pct={42} tone="emerald" label="Housing progress" />
    )
    const track = container.firstElementChild as HTMLElement
    expect(
      track.outerHTML.startsWith(
        '<div class="bg-muted h-1.5 w-40 overflow-hidden rounded-full" role="progressbar" aria-label="Housing progress" aria-valuenow="42">'
      )
    ).toBe(true)
    const fill = track.firstElementChild as HTMLElement
    expect(fill.className).toBe(`${TRACK_TONE.emerald} h-1.5 rounded-full transition-all`)
    expect(fill.getAttribute('style')).toBe('width: 42%;')
  })
})

describe('RatioBar', () => {
  it('draws two spans that share the track by ratio', () => {
    const { container } = render(<RatioBar pct={30} />)
    const track = container.firstElementChild as HTMLElement
    expect(track.className).toBe('bg-muted relative flex h-2.5 overflow-hidden rounded-full')
    const [a, b] = Array.from(track.children) as [HTMLElement, HTMLElement]
    expect(a.className).toBe('min-w-1 bg-stone-300 dark:bg-stone-600')
    expect(a.style.flexGrow).toBe('30')
    expect(a.style.flexShrink).toBe('1')
    expect(a.style.flexBasis).toBe('0px')
    expect(b.getAttribute('class')).toBeNull()
    expect(b.style.flexGrow).toBe('70')
  })
})

describe('FillMeter', () => {
  it('null pct draws the bare track with no testid', () => {
    const { container } = render(<FillMeter pct={null} over={0} testId="meter" />)
    const el = container.firstElementChild as HTMLElement
    expect(el.className).toBe(`block h-2.5 rounded-full ${TRACK}`)
    expect(el.getAttribute('data-testid')).toBeNull()
    expect(el.children).toHaveLength(0)
  })

  it('140 % fills the track and stripes the overage', () => {
    const { container } = render(<FillMeter pct={140} over={40} testId="meter" />)
    const el = container.firstElementChild as HTMLElement
    expect(el.outerHTML.startsWith('<span data-testid="meter" class="relative block h-2.5')).toBe(
      true
    )
    expect(el.className).toBe(`relative block h-2.5 min-w-0 overflow-hidden rounded-full ${TRACK}`)
    const [fill, stripes] = Array.from(el.children) as [HTMLElement, HTMLElement]
    expect(fill.className).toBe('bg-forest-700 dark:bg-forest-400 absolute inset-y-0')
    expect(fill.getAttribute('style')).toBe('left: 0px; width: 100%;')
    expect(stripes.className).toBe(`absolute inset-y-0 ${STRIPES}`)
    expect(stripes.getAttribute('style')).toBe('left: 60%; width: 40%;')
  })

  it('in a list it is the slim bright bar of the charts beside it', () => {
    const { container } = render(<FillMeter pct={120} over={20} look="list" />)
    const el = container.firstElementChild as HTMLElement
    expect(el).toHaveClass('h-2')
    expect(el).not.toHaveClass('h-2.5')
    const [fill, stripes] = Array.from(el.children) as [HTMLElement, HTMLElement]
    expect(fill.className).toBe('absolute inset-y-0')
    expect(fill.style.background).toBe('rgb(0, 179, 119)')
    expect(stripes.className).toBe(`absolute inset-y-0 ${STRIPES}`)
  })

  it('draws no stripes when nothing is over', () => {
    const { container } = render(<FillMeter pct={50} over={0} />)
    expect((container.firstElementChild as HTMLElement).children).toHaveLength(1)
  })
})

describe('DivergingBar', () => {
  it('positive goes right in the good tone', () => {
    const { container } = render(<DivergingBar value={10} scale={20} show />)
    const bar = container.querySelector('[data-pace-bar]') as HTMLElement
    expect(bar.className).toBe(`absolute top-1.5 h-2 left-1/2 rounded-r ${DIVERGING_TONE.good}`)
    expect(bar.getAttribute('style')).toBe('width: 25%;')
  })

  it('negative goes left in the bad tone', () => {
    const { container } = render(<DivergingBar value={-10} scale={20} show />)
    const bar = container.querySelector('[data-pace-bar]') as HTMLElement
    expect(bar.className).toBe(`absolute top-1.5 h-2 right-1/2 rounded-l ${DIVERGING_TONE.bad}`)
  })

  it.each([
    [10, `left-1/2 rounded-r ${DIVERGING_TONE.bad}`],
    [-10, `right-1/2 rounded-l ${DIVERGING_TONE.good}`],
  ])('where up is bad, %i keeps its side and changes its tone', (value, look) => {
    const { container } = render(<DivergingBar value={value} scale={20} show upIsBad />)
    const bar = container.querySelector('[data-pace-bar]') as HTMLElement
    expect(bar.className).toBe(`absolute top-1.5 h-2 ${look}`)
  })

  it('show=false draws no bar', () => {
    const { container } = render(<DivergingBar value={10} scale={20} show={false} />)
    expect(container.querySelector('[data-pace-bar]')).toBeNull()
    expect((container.firstElementChild as HTMLElement).className).toBe('relative h-5')
    expect(container.firstElementChild?.children).toHaveLength(2)
  })
})

describe('SpendMeter', () => {
  it('draws the title, one fill per round, the over stripe and the ghost', () => {
    const { container, getByTestId } = render(
      <SpendMeter
        title="Spent so far"
        fills={[
          { round: 1, leftPct: 0, widthPct: 20 },
          { round: 2, leftPct: 20, widthPct: 10 },
        ]}
        over={{ leftPct: 90, widthPct: 10 }}
        ghostPct={25}
      />
    )
    const outer = container.firstElementChild as HTMLElement
    expect(outer.className).toBe('relative mt-1.5 h-2 min-w-[90px]')
    expect(outer.getAttribute('title')).toBe('Spent so far')
    const inner = outer.firstElementChild as HTMLElement
    expect(inner.className).toBe('bg-muted relative h-2 overflow-hidden rounded-full')
    const fills = Array.from(inner.children) as [HTMLElement, HTMLElement, HTMLElement]
    expect(fills).toHaveLength(3)
    expect(fills[0].className).toBe(`absolute inset-y-0 ${SPEND_ROUND_FILL[1]}`)
    expect(fills[1].className).toBe(`absolute inset-y-0 ${SPEND_ROUND_FILL[2]}`)
    expect(fills[2].className).toContain('repeating-linear-gradient')
    expect(fills[0].getAttribute('style')).toBe('left: 0%; width: 20%;')
    const ghost = getByTestId('spend-ghost')
    expect(ghost.tagName).toBe('B')
    expect(ghost.getAttribute('style')).toBe('left: 25%;')
  })

  it('draws no ghost without a ghost pct', () => {
    const { container } = render(<SpendMeter title="t" fills={[]} over={null} ghostPct={null} />)
    expect(container.querySelector('[data-testid="spend-ghost"]')).toBeNull()
  })
})
