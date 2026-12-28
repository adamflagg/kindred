import { describe, expect, it } from 'vitest'
import { placeWords } from './placeWords'

const WITHIN = { left: 0, top: 0, right: 400, bottom: 200 }
const base = { at: { x: 100, y: 100 }, width: 80, height: 14, within: WITHIN, lines: [], boxes: [] }

describe('placeWords', () => {
  it('puts the words close by when nothing is in the way', () => {
    const box = placeWords(base)!
    expect(Math.hypot(box.left - 100, box.top - 100)).toBeLessThan(40)
    expect(box.right - box.left).toBe(80)
    expect(box.bottom - box.top).toBe(14)
  })

  it('goes round a line that crosses the nearest place, at a slant too', () => {
    const lines = [
      [
        { x: 0, y: 160 },
        { x: 400, y: 60 },
      ],
    ]
    const box = placeWords({ ...base, at: { x: 100, y: 135 }, lines })!
    const yAt = (x: number) => 160 - x / 4
    const above = box.bottom < Math.min(yAt(box.left), yAt(box.right))
    const below = box.top > Math.max(yAt(box.left), yAt(box.right))
    expect(above || below).toBe(true)
  })

  it('keeps off other words, and inside the plot', () => {
    const taken = { left: 90, top: 60, right: 400, bottom: 200 }
    const box = placeWords({ ...base, boxes: [taken] })!
    expect(box.right <= taken.left || box.bottom <= taken.top).toBe(true)
    const corner = placeWords({ ...base, at: { x: 398, y: 198 } })!
    expect(corner.right).toBeLessThanOrEqual(400)
    expect(corner.bottom).toBeLessThanOrEqual(200)
  })

  it('gives no place rather than one on a line', () => {
    const comb = Array.from({ length: 21 }, (_, i) => [
      { x: i * 20, y: 0 },
      { x: i * 20, y: 200 },
    ])
    expect(placeWords({ ...base, lines: comb })).toBeNull()
  })
})
