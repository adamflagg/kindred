import { render } from '@testing-library/react'
import gsap from 'gsap'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { session } from '../../test/explorerSession'
import type { BookLink } from './bookModel'
import { ConnectorLayer } from './ConnectorLayer'
import type { LineShape } from './useBookLayout'

const shape = (n: number, kind: BookLink['kind'] = 'rule', d = 'M0,0'): LineShape => {
  const child = session(2027, n)
  const parent = session(2026, n)
  return {
    link: { from: child.id, to: parent.id, kind, child, parent, badge: null },
    d,
    from: { x: 0, y: 0 },
    to: { x: 1, y: 1 },
    middle: { x: 0, y: 0 },
  }
}
const NONE = new Set<string>()
const layer = (shapes: LineShape[]) => <ConnectorLayer shapes={shapes} lit={NONE} over={null} />

const drawn = vi.spyOn(gsap, 'fromTo')
const faded = vi.spyOn(gsap, 'from')
/** The lines each call drew in, by the card they leave. */
const lines = (calls: ReadonlyArray<readonly unknown[]>) =>
  calls
    .flatMap(([els]) => els as Element[])
    .filter((el) => el.tagName === 'path')
    .map((el) => (el as SVGElement).dataset['from'])

beforeEach(() => {
  drawn.mockClear()
  faded.mockClear()
})

describe('ConnectorLayer: drawing in', () => {
  it('draws every line in when it comes up, and only a new one after an edit', () => {
    const view = render(layer([shape(1), shape(2)]))
    expect(lines(drawn.mock.calls)).toEqual(['2027:1', '2027:2'])
    drawn.mockClear()
    view.rerender(layer([shape(1), shape(2), shape(3)]))
    expect(lines(drawn.mock.calls)).toEqual(['2027:3'])
  })

  it('leaves a line that only moved, or is now saved, alone', () => {
    const view = render(layer([shape(1), shape(2)]))
    drawn.mockClear()
    view.rerender(layer([shape(1, 'rule', 'M5,5'), shape(2, 'hand')]))
    expect(lines(drawn.mock.calls)).toEqual([])
    expect(lines(faded.mock.calls)).toEqual([])
  })

  it('draws a likely match in once it is a link', () => {
    const view = render(layer([shape(1, 'likely')]))
    expect(lines(faded.mock.calls)).toEqual(['2027:1'])
    drawn.mockClear()
    view.rerender(layer([shape(1, 'hand')]))
    expect(lines(drawn.mock.calls)).toEqual(['2027:1'])
  })
})
