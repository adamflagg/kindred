import { describe, expect, it } from 'vitest'
import { isEligibleSwapTarget, swapMoves } from './bunkSwap'
import type { BunkWithCampers } from '../types/app-types'

function makeBunk(overrides: Partial<BunkWithCampers>): BunkWithCampers {
  return {
    id: 'bunk-1',
    cm_id: 1001,
    name: 'G-3',
    gender: 'F',
    is_active: true,
    sort_order: 0,
    year: 2026,
    created: '2026-01-01T00:00:00Z',
    updated: '2026-01-01T00:00:00Z',
    collectionId: 'bunks',
    collectionName: 'bunks',
    campers: [],
    occupancy: 0,
    utilization: 0,
    ...overrides,
  } as BunkWithCampers
}

describe('isEligibleSwapTarget', () => {
  it('returns false when candidate is the source bunk itself', () => {
    const source = makeBunk({ id: 'bunk-a', gender: 'F' })
    expect(isEligibleSwapTarget(source, source)).toBe(false)
  })

  it('returns false for the "Removed cabin" sentinel name', () => {
    const source = makeBunk({ id: 'a', gender: 'F', name: 'G-3' })
    const candidate = makeBunk({ id: 'b', gender: 'F', name: 'Removed cabin' })
    expect(isEligibleSwapTarget(source, candidate)).toBe(false)
  })

  it('returns false when candidate is an AG bunk', () => {
    const source = makeBunk({ id: 'a', gender: 'F', name: 'G-3' })
    const ag = makeBunk({ id: 'b', gender: 'F', name: 'AG-8' })
    expect(isEligibleSwapTarget(source, ag)).toBe(false)
  })

  it('returns false when source is an AG bunk', () => {
    const source = makeBunk({ id: 'a', gender: 'F', name: 'AG-7' })
    const candidate = makeBunk({ id: 'b', gender: 'F', name: 'G-9' })
    expect(isEligibleSwapTarget(source, candidate)).toBe(false)
  })

  it('returns false when genders differ', () => {
    const source = makeBunk({ id: 'a', gender: 'F', name: 'G-3' })
    const candidate = makeBunk({ id: 'b', gender: 'M', name: 'B-3' })
    expect(isEligibleSwapTarget(source, candidate)).toBe(false)
  })

  it('returns true for same-gender non-AG candidate with different id', () => {
    const source = makeBunk({ id: 'a', gender: 'F', name: 'G-3' })
    const candidate = makeBunk({ id: 'b', gender: 'F', name: 'G-10b' })
    expect(isEligibleSwapTarget(source, candidate)).toBe(true)
  })
})

describe('swapMoves', () => {
  it('sends every camper in A to B and every camper in B to A', () => {
    const bunkA = makeBunk({
      id: 'bunk-a',
      campers: [{ id: 'c1' } as never, { id: 'c2' } as never],
    })
    const bunkB = makeBunk({ id: 'bunk-b', campers: [{ id: 'c3' } as never] })

    expect(swapMoves(bunkA, bunkB)).toEqual([
      { camperId: 'c1', bunkId: 'bunk-b' },
      { camperId: 'c2', bunkId: 'bunk-b' },
      { camperId: 'c3', bunkId: 'bunk-a' },
    ])
  })

  it('has no moves when both bunks are empty', () => {
    expect(swapMoves(makeBunk({ id: 'a' }), makeBunk({ id: 'b' }))).toEqual([])
  })

  it('is a plain move when one side is empty', () => {
    const bunkA = makeBunk({ id: 'a', campers: [{ id: 'c1' } as never] })
    expect(swapMoves(bunkA, makeBunk({ id: 'b' }))).toEqual([{ camperId: 'c1', bunkId: 'b' }])
  })
})
