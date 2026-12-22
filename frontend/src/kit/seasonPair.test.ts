import { describe, expect, it } from 'vitest'

import { pairAfterClick, pairAfterStep } from './seasonPair'

const SEASONS = [2022, 2023, 2024, 2025, 2026, 2027]

describe('pairAfterClick', () => {
  it.each([
    [2025, 2025, { kind: 'turn', left: 2024 }],
    [2023, 2024, { kind: 'turn', left: 2024 }],
    [2025, 2023, { kind: 'turn', left: 2023 }],
    [2022, 2025, { kind: 'turn', left: 2024 }],
    [2024, 2025, { kind: 'turn', left: 2025 }],
    [2026, 2027, { kind: 'edge', side: 'right' }],
    [2022, 2022, { kind: 'edge', side: 'left' }],
  ])('with %i on the left page, clicking %i', (left, clicked, expected) => {
    expect(pairAfterClick(SEASONS, left, clicked)).toEqual(expected)
  })
})

describe('pairAfterStep', () => {
  it('steps the pair one season older or newer', () => {
    expect(pairAfterStep(SEASONS, 2024, -1)).toEqual({ kind: 'turn', left: 2023 })
    expect(pairAfterStep(SEASONS, 2024, 1)).toEqual({ kind: 'turn', left: 2025 })
  })

  it('answers an edge at either end', () => {
    expect(pairAfterStep(SEASONS, 2022, -1)).toEqual({ kind: 'edge', side: 'left' })
    expect(pairAfterStep(SEASONS, 2026, 1)).toEqual({ kind: 'edge', side: 'right' })
  })
})

describe('seasons given newest first', () => {
  it('answers as if they were oldest first', () => {
    const newestFirst = [...SEASONS].reverse()
    expect(pairAfterClick(newestFirst, 2025, 2023)).toEqual(pairAfterClick(SEASONS, 2025, 2023))
    expect(pairAfterClick(newestFirst, 2026, 2027)).toEqual({ kind: 'edge', side: 'right' })
    expect(pairAfterStep(newestFirst, 2022, -1)).toEqual({ kind: 'edge', side: 'left' })
  })
})
