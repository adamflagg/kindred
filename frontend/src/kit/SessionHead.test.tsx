import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { entries } from './registry/chrome'
import { SessionHead } from './SessionHead'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const classSet = (el: Element) => set(el.getAttribute('class') ?? '')
const expectClasses = (el: Element, expected: string) => expect(classSet(el)).toEqual(set(expected))

describe('SessionHead (page-head capture)', () => {
  it('summer: div.mb-4 > card-lodge p-3 sm:p-4 > flex items-center gap-3 > children then ml-auto actions', () => {
    const { container } = render(
      <SessionHead variant="summer" actions={<button>Act</button>}>
        <span>Title</span>
      </SessionHead>
    )
    const root = container.firstElementChild!
    expect(root.tagName).toBe('DIV')
    expectClasses(root, 'mb-4')
    const card = root.firstElementChild!
    expectClasses(card, 'card-lodge p-3 sm:p-4')
    const row = card.firstElementChild!
    expectClasses(row, 'flex items-center gap-3')
    expect(row.children[0]).toBe(screen.getByText('Title'))
    expectClasses(row.children[1]!, 'ml-auto flex items-center gap-2')
    expect(row.children[1]!.firstElementChild).toBe(screen.getByRole('button'))
  })

  it('weekend: header root, flex-wrap row; printHidden adds print:hidden', () => {
    const { container, rerender } = render(
      <SessionHead variant="weekend" actions={<span>A</span>}>
        <span>Title</span>
      </SessionHead>
    )
    const root = container.firstElementChild!
    expect(root.tagName).toBe('HEADER')
    expectClasses(root, 'mb-4')
    expectClasses(root.firstElementChild!, 'card-lodge p-3 sm:p-4')
    const row = root.firstElementChild!.firstElementChild!
    expectClasses(row, 'flex flex-wrap items-center gap-3')
    expectClasses(row.children[1]!, 'ml-auto flex items-center gap-2')

    rerender(
      <SessionHead variant="weekend" printHidden actions={<span>A</span>}>
        <span>Title</span>
      </SessionHead>
    )
    expectClasses(container.firstElementChild!, 'mb-4 print:hidden')
  })

  it('every SessionHead export has a page-head registry entry', () => {
    const ids = entries.filter((e) => e.export === 'SessionHead').map((e) => e.id)
    expect(ids.sort()).toEqual(['page-head.session-head-summer', 'page-head.session-head-weekend'])
    for (const e of entries.filter((e) => e.export === 'SessionHead')) {
      expect(e.family).toBe('page-head')
    }
  })
})
