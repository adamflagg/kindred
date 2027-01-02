import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TableSortHeader } from './TableSortHeader'
import { TABLE_LOOK, levelHead, noLines } from './tableLooks'

function header(props: Partial<Parameters<typeof TableSortHeader>[0]>) {
  render(
    <table>
      <thead>
        <tr>
          <TableSortHeader label="Count" direction={null} onSort={() => {}} {...props} />
        </tr>
      </thead>
    </table>
  )
  return screen.getByRole('button', { name: /^Count/ })
}

describe('TableSortHeader alignment (#3207 PR 10 scan)', () => {
  it('a bare header follows its column: right over numbers', () => {
    expect(header({ bare: true, align: 'right' }).className).toContain('justify-end')
  })

  it('a bare header follows its column: left over names', () => {
    const button = header({ bare: true, align: 'left' })
    expect(button.className).not.toContain('justify-center')
    expect(button.className).not.toContain('justify-end')
  })

  it('a bare header can centre over a grouped band', () => {
    expect(header({ bare: true, align: 'center' }).className).toContain('justify-center')
  })

  it('the default look keeps a number header on the right', () => {
    expect(header({}).className).toContain('justify-end')
  })

  it('draws the figures head by default', () => {
    header({})
    const th = screen.getByRole('columnheader')
    for (const token of TABLE_LOOK.figures.thNum.split(/\s+/)) {
      expect(th.className).toContain(token)
    }
  })

  it("takes the head of its table's own look", () => {
    header({ look: TABLE_LOOK.list, align: 'left' })
    expect(screen.getByRole('columnheader').className.trim()).toBe(TABLE_LOOK.list.th)
  })

  it('follows the choices its table made: no lines, a level head', () => {
    const look = levelHead(noLines(TABLE_LOOK.figures))
    header({ look })
    expect(screen.getByRole('columnheader').className.trim()).toBe(look.thNum)
  })

  it("a centred header's note number takes no room, so its word stays on the column's middle", () => {
    const button = header({ align: 'center', labelSuffix: <sup>1</sup> })
    const mark = screen.getByText('1').parentElement
    expect(button).toContainElement(mark)
    expect(mark).toHaveClass('w-0')
    // ... and the arrow past it has its room on both sides, so the word stays in the middle
    expect(button).toHaveClass('px-[13px]')
  })

  it('a note number beside any other header keeps its own room', () => {
    header({ align: 'right', labelSuffix: <sup>1</sup> })
    expect(screen.getByText('1').closest('.w-0')).toBeNull()
  })

  it("bare keeps only the caller's classes", () => {
    header({ bare: true, className: 'px-2' })
    expect(screen.getByRole('columnheader').className).toBe('px-2')
  })
})
