import { expect } from 'vitest'

/** The one row above a list (kit/ToolbarParts `list`, `listCard`, `listDialog`) that holds `el`. */
export function listRowOf(el: HTMLElement): HTMLElement {
  const row = el.closest<HTMLElement>('[class~="min-h-[30px]"]')
  if (!row) throw new Error('not in a row above a list')
  return row
}

/** Each of these stands in one and the same row, in this order from left to right. */
export function expectOneRow(...els: HTMLElement[]): void {
  const row = listRowOf(els[0]!)
  els.forEach((el, i) => {
    expect(listRowOf(el)).toBe(row)
    const before = els[i - 1]
    if (before) {
      expect(before.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })
}
