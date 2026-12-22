import { describe, expect, it } from 'vitest'
import { alignColumns, type AlignBlock } from './alignColumns'

/** One card per block, at these natural tops. */
const blocks = (tops: Record<string, number>): AlignBlock[] =>
  Object.entries(tops).map(([key, top]) => ({ items: [{ key, top }] }))

describe('alignColumns', () => {
  it('leaves a difference of up to 14 px as a slope', () => {
    expect(alignColumns(blocks({ o: 10 }), blocks({ n: 24 }), [{ from: 'n', to: 'o' }])).toEqual({
      older: [0],
      newer: [0],
    })
  })

  it('pushes the older row down to its newer card, and everything after it moves with it', () => {
    const got = alignColumns(blocks({ a: 0, b: 40 }), blocks({ x: 0, y: 100 }), [
      { from: 'x', to: 'a' },
      { from: 'y', to: 'b' },
    ])
    expect(got).toEqual({ older: [0, 60], newer: [0, 0] })
  })

  it('pushes the newer row down when the older one sits lower, once per newer row', () => {
    const got = alignColumns(blocks({ a: 80, b: 120 }), blocks({ x: 0 }), [
      { from: 'x', to: 'a' },
      { from: 'x', to: 'b' },
    ])
    expect(got).toEqual({ older: [0, 0], newer: [80] })
  })

  it('counts the rows it already moved: a later pair is measured from where it now sits', () => {
    const got = alignColumns(blocks({ a: 0, b: 40 }), blocks({ x: 60, y: 100 }), [
      { from: 'x', to: 'a' },
      { from: 'y', to: 'b' },
    ])
    expect(got).toEqual({ older: [60, 0], newer: [0, 0] })
  })

  it('lines a frame up by its first joined card, against the highest of its lines', () => {
    const older: AlignBlock[] = [
      {
        items: [
          { key: 'lone', top: 10 },
          { key: 'whole', top: 50 },
        ],
      },
    ]
    const newer = blocks({ p1: 90, p2: 130 })
    expect(
      alignColumns(older, newer, [
        { from: 'p2', to: 'whole' },
        { from: 'p1', to: 'whole' },
      ])
    ).toEqual({ older: [40], newer: [0, 0] })
  })
})
