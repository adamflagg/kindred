import { KIT_BAND, KIT_RULE } from '../kit/kitStyles'

/** What `every` says of a set of cells. */
const of = (cells: readonly Element[], holds: (className: string) => boolean) => {
  const n = cells.filter((cell) => holds(cell.className)).length
  return n === 0 ? 'none' : n === cells.length ? 'all' : `${String(n)} of ${String(cells.length)}`
}

/**
 * How a table's cells are drawn, read off their classes: lines between columns, the grey head, 5px or 8px of air.
 * `cells` is every body cell that is not a band or a cell bringing its own padding (`p-0`).
 */
export function tableShape(heads: readonly Element[], body: readonly Element[]) {
  const cells = body.filter((c) => !c.className.includes(KIT_BAND))
  const padded = cells.filter((c) => !/(^| )p-0( |$)/.test(c.className))
  return {
    lines: of([...heads, ...cells], (c) => c.includes(KIT_RULE)),
    greyHeads: of(heads, (c) => /(^| )bg-muted( |$)/.test(c)),
    close: of(padded, (c) => c.includes('py-[5px]')),
    airy: of(padded, (c) => /(^| )py-2( |$)/.test(c)),
  }
}

/** The same for a real `<table>`. */
export const shapeOfTable = (table: Element) =>
  tableShape(
    [...table.querySelectorAll('thead th')],
    [...table.querySelectorAll('tbody td, tbody th')]
  )

export const LIST_SHAPE = { lines: 'none', greyHeads: 'all', close: 'all', airy: 'none' }
export const AIRY_LIST_SHAPE = { lines: 'none', greyHeads: 'all', close: 'none', airy: 'all' }
export const FIGURES_SHAPE = { lines: 'all', greyHeads: 'all', close: 'all', airy: 'none' }
export const AIRY_FIGURES_SHAPE = { lines: 'all', greyHeads: 'all', close: 'none', airy: 'all' }

/** The body rows, bands apart, whose cells don't stand at the middle: a tick box, an icon and a word then sit askew. */
export const unlevelRows = (table: Element) =>
  [...table.querySelectorAll('tbody tr')].filter(
    (r) => !r.innerHTML.includes(KIT_BAND) && !r.className.includes('[&>*]:align-middle')
  )

/** The rows that answer the pointer: only those a click opens may (owner, 2026-12-31). */
export const litRows = (rows: readonly Element[]) =>
  rows.filter((r) => r.className.includes('hover'))
