import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { listPlace } from './listPlace'
import { Picker } from './Picker'

const WINDOW = { top: 0, bottom: 768, left: 0, right: 1024 }
const button = (over: Partial<DOMRect>) => ({
  top: 100,
  bottom: 130,
  left: 40,
  right: 160,
  ...over,
})

describe('listPlace', () => {
  it('leaves a list that has the room where it is: under the button, from its left edge', () => {
    expect(listPlace(button({}), { width: 200, height: 260 }, WINDOW)).toEqual({
      above: false,
      fromRight: false,
      maxHeight: null,
    })
  })

  it('opens over the button when the list would run past the bottom and there is more room above', () => {
    const place = listPlace(button({ top: 700, bottom: 730 }), { width: 200, height: 260 }, WINDOW)
    expect(place).toMatchObject({ above: true, maxHeight: null })
  })

  it('stays under the button and scrolls inside when that is the larger side', () => {
    const place = listPlace(
      button({ top: 60, bottom: 90 }),
      { width: 200, height: 260 },
      { ...WINDOW, bottom: 290 }
    )
    expect(place).toMatchObject({ above: false, maxHeight: 290 - 90 - 12 })
  })

  it('never gets so low that four rows no longer fit', () => {
    const place = listPlace(
      button({ top: 20, bottom: 50 }),
      { width: 200, height: 260 },
      { ...WINDOW, bottom: 80 }
    )
    expect(place).toMatchObject({ above: false, maxHeight: 104 })
  })

  // What runs past the top of a box that scrolls can't be scrolled to; what runs past its foot can.
  it('stays under the button when over it four rows would not fit either', () => {
    const place = listPlace(
      button({ top: 160, bottom: 190 }),
      { width: 200, height: 260 },
      { ...WINDOW, top: 100, bottom: 200 }
    )
    expect(place).toMatchObject({ above: false, maxHeight: 104 })
  })

  it('runs from the right edge of the button when it would lose its end at the right', () => {
    const near = button({ left: 900, right: 1000 })
    expect(listPlace(near, { width: 300, height: 100 }, WINDOW).fromRight).toBe(true)
  })

  it('keeps the left edge when the other way loses the front of the words', () => {
    const tight = button({ left: 100, right: 200 })
    expect(listPlace(tight, { width: 300, height: 100 }, { ...WINDOW, right: 350 }).fromRight).toBe(
      false
    )
  })

  it('a list asked to run from the right goes back when that loses its front', () => {
    const near = button({ left: 20, right: 120 })
    expect(listPlace(near, { width: 300, height: 100 }, WINDOW, true).fromRight).toBe(false)
    const roomy = button({ left: 500, right: 600 })
    expect(listPlace(roomy, { width: 300, height: 100 }, WINDOW, true).fromRight).toBe(true)
  })
})

describe('a Picker near an edge', () => {
  afterEach(() => vi.restoreAllMocks())

  const OPTIONS = [
    { value: 'a', label: 'Bunk With' },
    { value: 'b', label: 'Not Bunk With' },
  ]

  /** The button's box, the list's size, and the box of whatever is marked `data-box`. */
  function lay({ at, box }: { at: Partial<DOMRect>; box?: Partial<DOMRect> }) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.hasAttribute('data-box')) return { ...new DOMRect(0, 0, 0, 0).toJSON(), ...box }
      if (this === document.documentElement) return new DOMRect(0, 0, 1024, 768)
      return { ...new DOMRect(0, 0, 0, 0).toJSON(), ...at }
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(180)
  }
  const open = () => {
    fireEvent.click(screen.getByRole('button', { name: /^Type: / }))
    return screen.getByRole('listbox')
  }

  it('opens over its button at the bottom of the window', () => {
    lay({ at: { top: 700, bottom: 730, left: 40, right: 160 } })
    render(<Picker label="Type" value="a" options={OPTIONS} onChange={() => {}} />)
    expect(open().style.bottom).toBe('calc(100% + 4px)')
  })

  it('opens over its button at the bottom of a dialog that scrolls, not cut off by it', () => {
    lay({
      at: { top: 400, bottom: 430, left: 40, right: 160 },
      box: { top: 100, bottom: 480, left: 0, right: 600 },
    })
    render(
      <div data-box style={{ overflowY: 'auto', overflowX: 'auto' }}>
        <Picker label="Type" value="a" options={OPTIONS} onChange={() => {}} />
      </div>
    )
    expect(open().style.bottom).toBe('calc(100% + 4px)')
  })

  it('writes nothing where the list has the room', () => {
    lay({ at: { top: 100, bottom: 130, left: 40, right: 160 } })
    render(<Picker label="Type" value="a" options={OPTIONS} onChange={() => {}} />)
    const list = open()
    expect([list.style.bottom, list.style.right, list.style.maxHeight]).toEqual(['', '', ''])
  })
})
