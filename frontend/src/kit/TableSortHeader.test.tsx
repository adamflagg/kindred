import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TableSortHeader } from './TableSortHeader'
import { TABLE_LOOK } from './tableLooks'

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

  it('draws the report header look by default', () => {
    header({})
    const th = screen.getByRole('columnheader')
    for (const token of [...TABLE_LOOK.report.th.split(/\s+/), 'text-right']) {
      expect(th.className).toContain(token)
    }
  })

  it("bare keeps only the caller's classes", () => {
    header({ bare: true, className: 'px-2' })
    expect(screen.getByRole('columnheader').className).toBe('px-2')
  })
})
