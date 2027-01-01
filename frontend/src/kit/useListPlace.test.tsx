import { fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useListPlace } from './useListPlace'

/** A list of `rows`, 40px each, as tall as its content unless its own style stops it. */
function Drop({ rows, width }: { rows: number; width?: number }) {
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState(rows)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useListPlace(open, button, list, width)
  return (
    <>
      <button ref={button} onClick={() => setOpen(!open)}>
        Add
      </button>
      {open && (
        <div ref={list} data-testid="list" data-rows={shown}>
          <button onClick={() => setShown(1)}>fewer</button>
          <button onClick={() => setShown(rows + 5)}>more</button>
          <div data-testid="rows" />
        </div>
      )}
    </>
  )
}

describe('useListPlace (window 1024 by 768)', () => {
  let at = new DOMRect()
  afterEach(() => vi.restoreAllMocks())

  function openAt(rect: DOMRect, rows = 5, width?: number) {
    at = rect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      return this === document.documentElement ? new DOMRect(0, 0, 1024, 768) : at
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      const natural = Number(this.dataset['rows'] ?? 0) * 40
      return Math.min(natural, parseFloat(this.style.maxHeight) || Infinity)
    })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(260)
    render(<Drop rows={rows} {...(width === undefined ? {} : { width })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    return screen.getByTestId('list')
  }
  const place = (list: HTMLElement) => {
    const { top, bottom, left, maxHeight } = list.style
    return { top, bottom, left, maxHeight }
  }

  it('stands under its button where there is room', () => {
    expect(place(openAt(new DOMRect(40, 100, 80, 20)))).toEqual({
      top: '124px',
      bottom: 'auto',
      left: '40px',
      maxHeight: '',
    })
  })

  it('stands over its button near the foot of the window', () => {
    // 768 - 700 + 4
    expect(place(openAt(new DOMRect(40, 700, 80, 20)))).toMatchObject({
      top: 'auto',
      bottom: '72px',
      maxHeight: '',
    })
  })

  it('is no taller than the room it has, on the roomier side', () => {
    // 768 - 320 - 4 - 8
    expect(place(openAt(new DOMRect(40, 300, 80, 20), 20))).toMatchObject({
      top: '324px',
      maxHeight: '436px',
    })
  })

  it('stays off the right edge', () => {
    // 1024 - 260 - 8
    expect(openAt(new DOMRect(950, 100, 40, 20)).style.left).toBe('756px')
  })

  it('takes the width it is told over the one it measures', () => {
    expect(openAt(new DOMRect(950, 100, 40, 20), 5, 332).style.left).toBe('684px')
  })

  it('follows its button when the page scrolls', () => {
    const list = openAt(new DOMRect(40, 100, 80, 20))
    at = new DOMRect(40, 50, 80, 20)
    fireEvent.scroll(window)
    expect(list.style.top).toBe('74px')
  })

  it('stays on its side while typing leaves fewer rows', () => {
    const list = openAt(new DOMRect(40, 600, 80, 20))
    expect(list.style.bottom).toBe('172px')
    fireEvent.click(screen.getByRole('button', { name: 'fewer' }))
    expect(list.style.bottom).toBe('172px')
  })

  it('moves over its button when rows that arrive late no longer fit under it', () => {
    const list = openAt(new DOMRect(40, 600, 80, 20), 3)
    expect(list.style.top).toBe('624px')
    fireEvent.click(screen.getByRole('button', { name: 'more' }))
    expect(list.style.bottom).toBe('172px')
  })

  it('keeps the rows where they were scrolled to', () => {
    openAt(new DOMRect(40, 300, 80, 20), 20)
    const rows = screen.getByTestId('rows')
    // As the browser does: the freed list has nothing to scroll, so it goes back to its start.
    let scrolled = 90
    Object.defineProperty(rows, 'scrollTop', {
      get: () => (rows.parentElement?.style.maxHeight === '' ? (scrolled = 0) : scrolled),
      set: (to: number) => (scrolled = to),
    })
    fireEvent.click(screen.getByRole('button', { name: 'more' }))
    expect(rows.scrollTop).toBe(90)
  })
})
