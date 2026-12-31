import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { FloatingQueueBadge } from './FloatingQueueBadge'
import { PAGE_TAB_BAR } from './PageTab'
import { TabRowFigure, TabRowFigures, TabRowNoteLink, TabRowTodo } from './TabRowFigures'

describe('TabRowFigures', () => {
  it('takes the free end of the tab row, two lines at most as tall as a tab', () => {
    const { container } = render(<TabRowFigures>x</TabRowFigures>)
    // `flex-1 basis-0`: it asks for no room of its own, so it never pushes a tab onto a second row.
    expect(container.firstElementChild).toHaveClass('flex-1', 'basis-0', 'flex-wrap', 'justify-end')
    // 14px words on 20px lines: two of them are the 40px of a tab.
    expect(container.firstElementChild).toHaveClass('text-sm', 'leading-5')
    expect(container.firstElementChild?.className).not.toMatch(/gap-y|(^| )gap-\d/)
  })

  it('stands in line with the tabs when there is one line, and centres a second line with it', () => {
    // Owner, 2026-12-26: with no note under them the figures are level with the tab names, not up where a pair starts.
    const { container } = render(<TabRowFigures>x</TabRowFigures>)
    expect(PAGE_TAB_BAR['row-figures'].split(' ')).toContain('items-center')
    expect(container.firstElementChild).toHaveClass('items-center')
    // Nothing of its own that would lift or stretch it off the row's centre.
    expect(container.firstElementChild?.className).not.toMatch(
      /(^| )(self-|h-|min-h-|content-|m[tby]-|p[tby]-)/
    )
  })

  it('keeps one figure and its words together', () => {
    render(<TabRowFigure>108 of 116 placed</TabRowFigure>)
    expect(screen.getByText('108 of 116 placed')).toHaveClass('whitespace-nowrap')
  })

  it('writes a note small, and lets a long one wrap', () => {
    render(<TabRowFigure small>3 cabin names need mapping</TabRowFigure>)
    expect(screen.getByText('3 cabin names need mapping')).toHaveClass('text-xs')
    expect(screen.getByText('3 cabin names need mapping')).not.toHaveClass('whitespace-nowrap')
  })
})

describe('TabRowNoteLink', () => {
  it('is a note staff can press: its words underlined, an arrow after them, in the grey of a note', () => {
    render(
      <MemoryRouter>
        <TabRowNoteLink to="/weekend/setup/unresolved?year=2027">
          3 cabin names need mapping
        </TabRowNoteLink>
      </MemoryRouter>
    )
    const link = screen.getByRole('link', { name: '3 cabin names need mapping' })
    expect(link).toHaveAttribute('href', '/weekend/setup/unresolved?year=2027')
    expect(link).toHaveClass('font-semibold', 'whitespace-nowrap')
    expect(link.className).not.toMatch(/text-(primary|amber|xs|sm)/)
    expect(screen.getByText('3 cabin names need mapping')).toHaveClass('underline')
    expect(link.querySelector('svg')).not.toBeNull()
  })
})

describe('TabRowTodo', () => {
  it('is one button in amber that says how many are left, and is told of a press', () => {
    const onClick = vi.fn()
    render(<TabRowTodo count={8} one="needs a bunk" many="need a bunk" onClick={onClick} />)
    const button = screen.getByRole('button', { name: '8 need a bunk' })
    expect(button).toHaveClass('text-amber-700', 'dark:text-amber-300')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('says "needs" for one, and nothing when nobody is left', () => {
    const { rerender, container } = render(
      <TabRowTodo count={1} one="needs a bunk" many="need a bunk" onClick={() => {}} />
    )
    expect(screen.getByRole('button', { name: '1 needs a bunk' })).toBeInTheDocument()
    rerender(<TabRowTodo count={0} one="needs a bunk" many="need a bunk" onClick={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('does not close the open queue by itself: the press belongs to its own click', () => {
    const onClose = vi.fn()
    render(
      <>
        <TabRowTodo count={1} one="needs a cabin" many="need a cabin" onClick={() => {}} />
        <p>the board</p>
        <FloatingQueueBadge
          items={['Birdsong']}
          sortKey={(x) => [x]}
          matches={(x, typed) => x.includes(typed)}
          renderList={(rows) => rows.join()}
          label="Unplaced"
          noun="families"
          cardSelector="[data-family-card]"
          emptyState={null}
          isExpanded
          onToggle={() => {}}
          onClose={onClose}
        />
      </>
    )
    fireEvent.mouseDown(screen.getByRole('button', { name: '1 needs a cabin' }))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.mouseDown(screen.getByText('the board'))
    expect(onClose).toHaveBeenCalledOnce()
  })
})
