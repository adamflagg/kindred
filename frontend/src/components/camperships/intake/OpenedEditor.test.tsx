/** What a row's button opened stays in view as it grows: Correct…'s fields, a refused save, Link…'s people once read. */
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { OpenedEditor } from './OpenedEditor'

describe('OpenedEditor', () => {
  let height = 100
  let resized = () => {}
  const disconnect = vi.fn()
  const scrolled: string[] = []
  beforeEach(() => {
    height = 100
    scrolled.length = 0
    disconnect.mockClear()
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height)
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback
        }
        observe() {}
        disconnect = disconnect
      }
    )
    vi.mocked(Element.prototype.scrollIntoView).mockImplementation(function (this: Element) {
      scrolled.push(this.tagName)
    })
  })
  afterEach(() => {
    vi.mocked(Element.prototype.scrollIntoView).mockReset()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  const open = () =>
    render(
      <table>
        <tbody>
          <tr data-aid-detail="">
            <td>
              <OpenedEditor>
                <button type="button">Save</button>
              </OpenedEditor>
            </td>
          </tr>
        </tbody>
      </table>
    )
  const grow = (px: number) => {
    height += px
    act(() => resized())
  }

  it('brings the opened part, then the editor, into view as it opens, and again each time it grows', () => {
    open()
    expect(scrolled).toEqual(['TR', 'DIV'])
    grow(26)
    expect(scrolled).toEqual(['TR', 'DIV', 'TR', 'DIV'])
  })

  it('leaves the list alone when it only shrinks, or when the observer reports its first size', () => {
    open()
    scrolled.length = 0
    grow(0)
    grow(-26)
    expect(scrolled).toEqual([])
    // Back to the height it opened at: that is growth again.
    grow(26)
    expect(scrolled).toEqual(['TR', 'DIV'])
  })

  it('stops watching once it closes', () => {
    open().unmount()
    expect(disconnect).toHaveBeenCalledOnce()
  })
})
