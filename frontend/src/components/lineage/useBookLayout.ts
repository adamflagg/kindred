/**
 * Measures the drawn book: pushes rows down so joined cards sit across from each other, then finds each line's curve
 * between its two cards. Positions are relative to the body, so scrolling moves nothing. It measures again when a
 * column or the body changes size (a resize, the panel beside it, a card that grew) and when the web fonts arrive.
 */
import { useLayoutEffect, useState, type RefObject } from 'react'
import { alignColumns, type AlignBlock } from './alignColumns'
import type { Book, BookLink } from './bookModel'

export interface LineShape {
  link: BookLink
  /** From the newer card's left edge to the older card's right edge. */
  d: string
  from: { x: number; y: number }
  to: { x: number; y: number }
  /** Where its tag sits: the middle of the gutter. */
  middle: { x: number; y: number }
}

const round = (n: number) => Math.round(n * 10) / 10
const marginOf = (el: HTMLElement) => parseFloat(el.style.marginTop) || 0

const rowsOf = (body: HTMLElement, side: 'older' | 'newer') => [
  ...body.querySelectorAll<HTMLElement>(`[data-column="${side}"] [data-row]`),
]

function align(body: HTMLElement, links: readonly BookLink[]) {
  const older = rowsOf(body, 'older')
  const newer = rowsOf(body, 'newer')
  // Each top with the margins already there taken off, so nothing is cleared first: clearing them would shorten the
  // box for a moment and lose the reader's place in it.
  const measure = (rows: readonly HTMLElement[]): AlignBlock[] => {
    let pushed = 0
    return rows.map((row) => {
      pushed += marginOf(row)
      return {
        items: [...row.querySelectorAll<HTMLElement>('[data-key]')].map((el) => ({
          key: el.dataset['key'] ?? '',
          top: el.getBoundingClientRect().top - pushed,
        })),
      }
    })
  }
  const margins = alignColumns(measure(older), measure(newer), links)
  const write = (rows: readonly HTMLElement[], of: readonly number[]) => {
    rows.forEach((row, i) => {
      const margin = round(of[i] ?? 0)
      row.style.marginTop = margin ? `${margin}px` : ''
    })
  }
  write(older, margins.older)
  write(newer, margins.newer)
}

function shapesOf(body: HTMLElement, links: readonly BookLink[]): LineShape[] {
  const origin = body.getBoundingClientRect()
  const cards = new Map(
    [...body.querySelectorAll<HTMLElement>('[data-key]')].map((el) => [el.dataset['key'], el])
  )
  const [olderColumn, newerColumn] = (['older', 'newer'] as const).map((side) =>
    body.querySelector(`[data-column="${side}"]`)?.getBoundingClientRect()
  )
  const gutter =
    olderColumn && newerColumn ? (olderColumn.right + newerColumn.left) / 2 - origin.left : null
  return links.flatMap((link) => {
    const a = cards.get(link.from)?.getBoundingClientRect()
    const b = cards.get(link.to)?.getBoundingClientRect()
    if (!a || !b) return []
    const from = {
      x: round(a.left - origin.left - 1),
      y: round(a.top + a.height / 2 - origin.top),
    }
    const to = {
      x: round(b.right - origin.left + 1),
      y: round(b.top + b.height / 2 - origin.top),
    }
    const bend = round((to.x - from.x) * 0.55)
    return [
      {
        link,
        from,
        to,
        middle: { x: round(gutter ?? (from.x + to.x) / 2), y: round((from.y + to.y) / 2) },
        d: `M${from.x},${from.y} C${from.x + bend},${from.y} ${to.x - bend},${to.y} ${to.x},${to.y}`,
      },
    ]
  })
}

/** The lines of `book`, or null while it moves (`still` false) or before they are measured. */
export function useBookLayout(
  body: RefObject<HTMLElement | null>,
  book: Book,
  still: boolean
): LineShape[] | null {
  const [drawn, setDrawn] = useState<LineShape[] | null>(null)
  // Gone the moment it moves, so after the move they are drawn in from nothing.
  if (!still && drawn) setDrawn(null)

  useLayoutEffect(() => {
    const el = body.current
    if (!el) return
    if (!still) {
      // The slide measures where cards end up, so they must already be lined up. Mid-slide, no measure is true.
      align(el, book.links)
      return
    }
    let gone = false
    const measure = () => {
      if (gone) return
      align(el, book.links)
      const shapes = shapesOf(el, book.links)
      setDrawn((was) =>
        was?.length === shapes.length &&
        was.every((s, i) => s.link === shapes[i]?.link && s.d === shapes[i].d)
          ? was
          : shapes
      )
    }
    measure()
    // jsdom has no font set.
    if ('fonts' in document) void document.fonts.ready.then(measure)
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    for (const column of el.querySelectorAll('[data-column]')) observer.observe(column)
    return () => {
      gone = true
      observer.disconnect()
    }
  }, [body, book, still])

  // After a refetch these are the old book's for one render, never painted: the effect above replaces them. Dropping
  // them instead would take every line away and draw it in again.
  return still ? drawn : null
}
