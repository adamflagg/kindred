import { describe, expect, it } from 'vitest'

import { atFullSize } from './fullSize'

/** As a browser lays out a fixed box: 200 wide, or what is left of an 800 px page beside it. */
const width = (box: HTMLElement) => Math.min(200, 800 - (Number.parseFloat(box.style.left) || 0))

describe('atFullSize', () => {
  it('reads the box with the whole page beside it, then puts it back where it stood', () => {
    const box = document.createElement('div')
    box.style.left = '740px'
    expect(width(box)).toBe(60)
    expect(atFullSize(box, width)).toBe(200)
    expect(box.style.left).toBe('740px')
  })

  it('leaves a box that has no place yet without one', () => {
    const box = document.createElement('div')
    expect(atFullSize(box, (el) => el.style.left)).toBe('0px')
    expect(box.style.left).toBe('')
  })
})
