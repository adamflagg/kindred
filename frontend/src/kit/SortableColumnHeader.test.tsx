import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { SortableColumnHeader } from './SortableColumnHeader'

/** `<th>` requires a `<table><thead><tr>` ancestor for its `columnheader` role
 *  to resolve the way real browsers and testing-library agree on. */
function renderInTable(ui: React.ReactElement) {
  return render(
    <table>
      <thead>
        <tr>{ui}</tr>
      </thead>
    </table>
  )
}

describe('SortableColumnHeader', () => {
  it('renders a real button', () => {
    renderInTable(<SortableColumnHeader label="Sleeps" direction={null} onSort={() => {}} />)
    expect(screen.getByRole('button', { name: 'Sleeps' })).toBeInTheDocument()
  })

  it('omits aria-sort entirely on an inactive column', () => {
    renderInTable(<SortableColumnHeader label="Sleeps" direction={null} onSort={() => {}} />)
    expect(screen.getByRole('columnheader')).not.toHaveAttribute('aria-sort')
  })

  it('sets aria-sort="ascending" when active ascending', () => {
    renderInTable(<SortableColumnHeader label="Sleeps" direction="ascending" onSort={() => {}} />)
    expect(screen.getByRole('columnheader')).toHaveAttribute('aria-sort', 'ascending')
  })

  it('sets aria-sort="descending" when active descending', () => {
    renderInTable(<SortableColumnHeader label="Sleeps" direction="descending" onSort={() => {}} />)
    expect(screen.getByRole('columnheader')).toHaveAttribute('aria-sort', 'descending')
  })

  it('puts aria-sort on the cell, not the button', () => {
    renderInTable(<SortableColumnHeader label="Sleeps" direction="ascending" onSort={() => {}} />)
    expect(screen.getByRole('button', { name: 'Sleeps' })).not.toHaveAttribute('aria-sort')
  })

  it('fires onSort once on click', async () => {
    const user = userEvent.setup()
    const onSort = vi.fn()
    renderInTable(<SortableColumnHeader label="Sleeps" direction={null} onSort={onSort} />)
    await user.click(screen.getByRole('button', { name: 'Sleeps' }))
    expect(onSort).toHaveBeenCalledTimes(1)
  })

  it('fires onSort on Enter', async () => {
    const user = userEvent.setup()
    const onSort = vi.fn()
    renderInTable(<SortableColumnHeader label="Sleeps" direction={null} onSort={onSort} />)
    screen.getByRole('button', { name: 'Sleeps' }).focus()
    await user.keyboard('{Enter}')
    expect(onSort).toHaveBeenCalledTimes(1)
  })

  it('fires onSort on Space', async () => {
    const user = userEvent.setup()
    const onSort = vi.fn()
    renderInTable(<SortableColumnHeader label="Sleeps" direction={null} onSort={onSort} />)
    screen.getByRole('button', { name: 'Sleeps' }).focus()
    await user.keyboard(' ')
    expect(onSort).toHaveBeenCalledTimes(1)
  })

  it('excludes the indicator from the accessible name', () => {
    renderInTable(<SortableColumnHeader label="Sleeps" direction="ascending" onSort={() => {}} />)
    // Exact string match proves the arrow is aria-hidden, not appended to the name.
    expect(screen.getByRole('button', { name: 'Sleeps' })).toBeInTheDocument()
  })

  it('renders as a div when as="div", still containing the button', () => {
    render(<SortableColumnHeader as="div" label="Camper" direction={null} onSort={() => {}} />)
    const header = screen.getByRole('columnheader')
    expect(header.tagName).toBe('DIV')
    expect(screen.getByRole('button', { name: 'Camper' })).toBeInTheDocument()
  })

  describe('the one arrow (owner, 2027-01-01, 462 a)', () => {
    const button = () => screen.getByRole('button')
    const arrow = () => {
      const found = [...button().querySelectorAll('svg')]
      expect(found).toHaveLength(1)
      return found[0]!
    }
    const header = (props: Partial<Parameters<typeof SortableColumnHeader>[0]> = {}) =>
      renderInTable(
        <SortableColumnHeader label="Sleeps" direction={null} onSort={() => {}} {...props} />
      )

    it('a column that is not sorted shows its word alone, and answers the pointer with a pale arrow', () => {
      header()
      expect(button()).toHaveTextContent(/^Sleeps$/)
      expect(button()).toHaveClass('group/sort', 'hover:text-foreground')
      expect(button()).not.toHaveClass('text-foreground')
      expect(arrow()).toHaveClass('opacity-0', 'group-hover/sort:opacity-45')
    })

    it('the sorted column is dark, word and arrow', () => {
      header({ direction: 'ascending' })
      expect(button()).toHaveClass('text-foreground')
      expect(arrow()).not.toHaveClass('opacity-0')
      expect(arrow()).not.toHaveClass('rotate-180')
    })

    it('points down when the highest is on top', () => {
      header({ direction: 'descending' })
      expect(arrow()).toHaveClass('rotate-180')
    })

    it('takes no room: it hangs on the word, so nothing moves with a click', () => {
      header()
      expect(arrow()).toHaveClass('absolute')
      expect(arrow().parentElement).toHaveClass('relative')
      expect(arrow().parentElement).toHaveTextContent(/^Sleeps$/)
    })

    it.each(['left', 'center'] as const)('stands after the word of a %s column', (align) => {
      header({ align })
      expect(arrow()).toHaveClass('left-[calc(100%+3px)]')
    })

    it('stands before the word over figures, so the word ends where they end', () => {
      header({ align: 'right' })
      expect(button()).toHaveClass('justify-end')
      expect(arrow()).toHaveClass('right-[calc(100%+3px)]')
      expect(arrow().getAttribute('class')).not.toContain('left-')
    })

    it('stands clear of a note number after the word', () => {
      header({ labelSuffix: <sup>1</sup> })
      expect(arrow()).toHaveClass('left-[calc(100%+11px)]')
    })

    // 3px to the word, 7 of arrow and 3 to the line are 13: a cell's own 8 and 5 more, in every column and at all times
    it.each([
      ['left', 'pr-[5px]'],
      ['right', 'pl-[5px]'],
      ['center', 'px-[5px]'],
    ] as const)('keeps the room of its arrow in a %s column, sorted or not', (align, room) => {
      header({ align })
      expect(button()).toHaveClass(room)
      cleanup()
      header({ align, direction: 'ascending' })
      expect(button()).toHaveClass(room)
    })

    it('a note number does not move the arrow before a word', () => {
      header({ align: 'right', labelSuffix: <sup>1</sup> })
      expect(arrow()).toHaveClass('right-[calc(100%+3px)]')
    })

    it.each([
      [undefined, false],
      ['ascending', false],
      ['descending', true],
    ] as const)(
      'under the pointer it points the way the first click sorts: %s',
      (firstSort, down) => {
        header(firstSort === undefined ? {} : { firstSort })
        expect(arrow().classList.contains('rotate-180')).toBe(down)
      }
    )
  })

  it("passes a style to its host cell (a pinned column's left offset)", () => {
    render(
      <table>
        <thead>
          <tr>
            <SortableColumnHeader
              label="Family"
              direction={null}
              onSort={vi.fn()}
              style={{ left: 110 }}
            />
          </tr>
        </thead>
      </table>
    )
    expect(screen.getByRole('columnheader', { name: 'Family' })).toHaveStyle({ left: '110px' })
  })
})
