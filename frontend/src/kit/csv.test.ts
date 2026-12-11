import { describe, expect, it } from 'vitest'

import { csvCell, withLinkLine } from './csv'

describe('csvCell (§11)', () => {
  it('writes numbers plain and signed, and nothing there as empty', () => {
    expect(csvCell(-1200)).toBe('-1200')
    expect(csvCell(2399.72)).toBe('2399.72')
    expect(csvCell(null)).toBe('')
    expect(csvCell('Emma Johnson')).toBe('Emma Johnson')
  })
})

describe('withLinkLine (D15: the file records the view it came from, at the end)', () => {
  it('adds a blank line and the link after the rows', () => {
    expect(withLinkLine([['a']], 'http://localhost/aid/requests?view=holds')).toEqual([
      ['a'],
      [],
      ['Link', 'http://localhost/aid/requests?view=holds'],
    ])
  })
})
