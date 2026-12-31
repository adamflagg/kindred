import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PipelineBatchList } from './PipelineBatchList'
import type { PipelineSummaryItem } from './types'

/**
 * The width a cell needs for the longest method the pipeline writes, `ai_candidate_disambiguated`, at the kit's 14px
 * with its padding and rule. Measured in Chrome: jsdom has no layout, so the column's own track is what is checked.
 */
const LONGEST_METHOD = 204

/** A long answer of the model: the field holds 1000 letters at most. */
const LONG_REASONING =
  'The first name fits three campers in this session. Quentin Wickersham goes to the same school and is in the same grade, so he is the likely one.'

/** What a row measures in these tests, by its Reasoning: jsdom has no layout. */
const TALL = 91
const SHORT = 31

function item(id: string, over: Partial<PipelineSummaryItem>): PipelineSummaryItem {
  return {
    id,
    run_id: 'run-1',
    trace_id: `trace-${id}`,
    original_request_id: `orig-${id}`,
    bunk_request_id: null,
    requester_cm_id: 12345,
    requester_name: 'Tamsin Kobayashi',
    target_name: 'Quentin Wickersham',
    source_field: 'bunk_request_form',
    session_cm_id: 1000001,
    request_type: 'bunk_with',
    final_status: 'RESOLVED',
    final_confidence: 0.95,
    resolution_method: 'ai_candidate_disambiguated',
    phase3_triggered: false,
    ai_reasoning_summary: '',
    pre_p1_action: 'parsed',
    year: 2026,
    disposition_reason: '',
    is_reciprocal: false,
    ...over,
  }
}

function show(items: PipelineSummaryItem[]) {
  render(
    <PipelineBatchList
      items={items}
      filters={{}}
      onFiltersChange={vi.fn()}
      onRowClick={vi.fn()}
      isLoading={false}
    />
  )
}

interface Track {
  least: number
  most: number
}

/** The column template: the least and the most of each column. A share of the rest has no most. */
function tracks(className: string): Track[] {
  const templates = className.split(' ').filter((c) => c.includes('grid-cols-['))
  // One template at every window width: a narrow window scrolls, it does not drop or cut a column.
  expect(templates).toHaveLength(1)
  return templates[0]!
    .slice('grid-cols-['.length, -1)
    .split('_')
    .map((t) => {
      const px = [...t.matchAll(/(\d+)px/g)].map((m) => Number(m[1]))
      return { least: px[0]!, most: t.includes('fr') ? Infinity : px.at(-1)! }
    })
}

const column = (name: string) =>
  screen.getAllByRole('columnheader').findIndex((h) => h.textContent === name)
const cellOf = (row: HTMLElement, name: string) => row.children[column(name)] as HTMLElement
const bodyRows = () => within(screen.getByRole('rowgroup')).getAllByRole('row')
const rowOf = (name: string) => bodyRows().find((r) => r.textContent.includes(name))!

const stubbed = ['clientHeight', 'clientWidth', 'offsetHeight', 'offsetWidth'] as const
const own = stubbed.map((k) => Object.getOwnPropertyDescriptor(HTMLElement.prototype, k))

beforeEach(() => {
  for (const k of stubbed) {
    Object.defineProperty(HTMLElement.prototype, k, {
      configurable: true,
      get(this: HTMLElement) {
        if (k !== 'offsetHeight' || !this.hasAttribute('data-index')) return 600
        return this.textContent.includes(LONG_REASONING) ? TALL : SHORT
      },
    })
  }
})
afterEach(() => {
  stubbed.forEach((k, i) => {
    const before = own[i]
    if (before) Object.defineProperty(HTMLElement.prototype, k, before)
    else Reflect.deleteProperty(HTMLElement.prototype, k)
  })
})

describe('PipelineBatchList columns', () => {
  it('shows Method and Reasoning whole: they wrap, at every window width, with no hover repeating them', () => {
    show([item('a', { ai_reasoning_summary: LONG_REASONING })])
    const row = bodyRows()[0]!
    for (const [name, text] of [
      ['Method', 'ai_candidate_disambiguated'],
      ['Reasoning', LONG_REASONING],
    ] as const) {
      const cell = cellOf(row, name)
      expect(cell).toHaveTextContent(text)
      expect(cell).toHaveClass('!whitespace-normal', '[overflow-wrap:anywhere]')
      expect(cell).not.toHaveClass('hidden')
      expect(cell).not.toHaveAttribute('title')
    }
    expect(screen.getAllByRole('columnheader')[column('Reasoning')]).not.toHaveClass('hidden')
  })

  it('is never narrower than its columns: the list scrolls sideways in its own box, head and rows together', () => {
    show([item('a', {})])
    const head = screen.getAllByRole('row')[0]!
    const columns = tracks(head.className)
    expect(tracks(bodyRows()[0]!.className)).toEqual(columns)

    expect(columns[column('Method')]!.least).toBeGreaterThanOrEqual(LONGEST_METHOD)
    // Camper and Target keep the room of a full name.
    expect(columns[column('Camper')]!.least).toBeGreaterThanOrEqual(159)
    expect(columns[column('Target')]!.least).toBeGreaterThanOrEqual(159)
    // The word and its sort arrow, which Method's head would cover: 98px, measured in Chrome.
    expect(columns[column('Confidence')]!.least).toBeGreaterThanOrEqual(98)
    // 40 to 60 letters a line, measured in Chrome.
    expect(columns[column('Reasoning')]!.least).toBeGreaterThanOrEqual(340)
    expect(columns[column('Reasoning')]!.most).toBeLessThanOrEqual(420)

    const sheet = head.parentElement!
    expect(sheet).toContainElement(screen.getByRole('rowgroup'))
    expect(sheet).toHaveStyle({ minWidth: `${columns.reduce((sum, c) => sum + c.least, 0)}px` })
    expect(sheet.parentElement).toHaveClass('overflow-auto')
    expect(head).toHaveClass('sticky', 'top-0')
  })

  it('keeps Reason on the first line of a tall row, beside the other columns', () => {
    show([item('a', { ai_reasoning_summary: LONG_REASONING, disposition_reason: 'self_ref' })])
    const cell = cellOf(bodyRows()[0]!, 'Reason')
    // The cell is as tall as its row, so only the line inside it may be centred.
    expect(cell).not.toHaveClass('items-center')
    expect(cell.children).toHaveLength(1)
    expect(cell.firstElementChild).toHaveClass('flex', 'h-5', 'items-center')
  })

  it('makes a row as tall as its Reasoning, and keeps that height with the row when the list is sorted', async () => {
    show([
      item('a', { requester_name: 'Tamsin Kobayashi', ai_reasoning_summary: LONG_REASONING }),
      item('b', { requester_name: 'Alistair Bhatt' }),
      item('c', { requester_name: 'Marlowe Vukovic' }),
    ])
    const at = (name: string) => rowOf(name).style.transform
    expect(rowOf('Tamsin').style.height).toBe('')
    expect(at('Tamsin')).toBe('translateY(0px)')
    expect(at('Alistair')).toBe(`translateY(${TALL}px)`)
    expect(at('Marlowe')).toBe(`translateY(${TALL + SHORT}px)`)
    expect(screen.getByRole('rowgroup')).toHaveStyle({ height: `${TALL + 2 * SHORT}px` })

    await userEvent.click(screen.getByRole('button', { name: /Camper/ }))
    expect(at('Alistair')).toBe('translateY(0px)')
    expect(at('Marlowe')).toBe(`translateY(${SHORT}px)`)
    expect(at('Tamsin')).toBe(`translateY(${2 * SHORT}px)`)
    expect(screen.getByRole('rowgroup')).toHaveStyle({ height: `${TALL + 2 * SHORT}px` })
  })

  it('keeps Camper in place while the list scrolls sideways: its head and its cells, over what passes under them', () => {
    show([item('a', { ai_reasoning_summary: LONG_REASONING }), item('b', {})])
    const heads = screen.getAllByRole('columnheader')
    const camper = [heads[column('Camper')]!, ...bodyRows().map((r) => cellOf(r, 'Camper'))]
    expect(camper).toHaveLength(3)
    for (const cell of camper) expect(cell).toHaveClass('sticky', 'left-0', 'z-[1]')
    // Opaque, so nothing shines through. A row's hover colours its cells, this one too.
    expect(camper[0]).toHaveClass('bg-muted')
    for (const cell of camper.slice(1)) expect(cell).toHaveClass('bg-card')
    for (const row of bodyRows()) expect(row).toHaveClass('[&:hover>*]:bg-muted')
    // Only Camper: the other columns scroll.
    for (const other of [...heads, ...bodyRows().flatMap((r) => [...r.children])]) {
      if (!camper.includes(other as HTMLElement)) expect(other).not.toHaveClass('sticky')
    }
  })

  it('gives Camper an edge on its right only while something is scrolled under it', async () => {
    show([item('a', {})])
    const box = () => screen.getByRole('rowgroup').parentElement!.parentElement!
    const scrollTo = (left: number) => {
      box().scrollLeft = left
      fireEvent.scroll(box())
    }
    // A named group: a plain one would show every head's sort arrow while the pointer is in the box.
    expect(box()).toHaveClass('group/scroll')
    expect(box()).not.toHaveClass('group')
    for (const cell of [
      screen.getAllByRole('columnheader')[column('Camper')]!,
      cellOf(bodyRows()[0]!, 'Camper'),
    ]) {
      expect(cell.className).toMatch(/group-data-\[scrolled=true\]\/scroll:border-r(?: |$)/)
      expect(cell.className).toMatch(/group-data-\[scrolled=true\]\/scroll:shadow-\[/)
    }

    expect(box()).not.toHaveAttribute('data-scrolled', 'true')
    scrollTo(40)
    expect(box()).toHaveAttribute('data-scrolled', 'true')
    scrollTo(0)
    expect(box()).not.toHaveAttribute('data-scrolled', 'true')

    // A search with no match takes the box away; the next one starts at its left.
    scrollTo(40)
    const search = screen.getByPlaceholderText('Search names...')
    await userEvent.type(search, 'zzz')
    expect(screen.queryByRole('rowgroup')).toBeNull()
    await userEvent.clear(search)
    expect(box()).not.toHaveAttribute('data-scrolled', 'true')
  })

  it('leaves the room of Camper free when Tab brings a head into view', () => {
    show([item('a', {})])
    const box = screen.getByRole('rowgroup').parentElement!.parentElement!
    const least = tracks(screen.getAllByRole('row')[0]!.className)[column('Camper')]!.least
    expect(box).toHaveStyle({ scrollPaddingLeft: `${least}px` })
  })

  it('does not move for the Camper head itself, which stands in that room: a click on it threw the list to the left', () => {
    show([item('a', {})])
    const box = screen.getByRole('rowgroup').parentElement!.parentElement!
    const room = parseInt(box.style.scrollPaddingLeft, 10)
    for (const head of screen.getAllByRole('columnheader')) {
      const button = within(head).getByRole('button')
      const shifted = [`-scroll-ml-[${room}px]`, `scroll-mr-[${room}px]`]
      // The browser looks for Camper's head past the room, where it counts as in view. Measured in Chrome.
      if (head.textContent === 'Camper') expect(button).toHaveClass(...shifted)
      else expect(button).not.toHaveClass(...shifted)
    }
  })

  it('leaves the room of the head free when Shift+Tab brings a row into view', () => {
    show([item('a', {}), item('b', {})])
    // The head is 26px, measured in Chrome.
    for (const row of bodyRows()) expect(row).toHaveClass('scroll-mt-[26px]')
  })
})
