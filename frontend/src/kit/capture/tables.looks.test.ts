/**
 * Every table in Analytics, and the three Manage and Compare tables that came with them, wears one of the two kit
 * looks (owner, 2026-12-31, question 359): lines between columns only for figures, a grey heading row, and air on a
 * list of people or sessions. Read off the captured pages, which the capture tests hold equal to what the app draws.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  AIRY_LIST_SHAPE,
  FIGURES_SHAPE,
  litRows,
  shapeOfTable,
  unlevelRows,
} from '../../test/tableShape'
import { CELL_BG, KIT_BAND, KIT_RULE_GROUP } from '../kitStyles'
import { FIXTURE_ROOT } from './fixture'

const tablesIn = (file: string) => {
  const box = document.createElement('div')
  box.innerHTML = readFileSync(join(FIXTURE_ROOT, `${file}.html`), 'utf-8')
  return [...box.querySelectorAll('table')]
}

/** A list: read along its rows. Session Details is his own pick; a camper list opens from every chart. */
const LISTS = [
  'table/session-details-table',
  'chip/session-details-table-retired-row',
  'chip/drill-down-modal-not-returning-dnr',
  'table/drill-down-modal',
  'table/drill-down-modal-household',
  'table/audit-log-tab',
  'chip/scenario-comparison-page-changes',
]

/** Figures: read down their columns. */
const FIGURES = ['table/day1-page', 'table/forecast-page', 'table/lodging-aliases-panel']

/** Today's Session fill: figures without lines, its rows as tight as the others' (owner, 2027-01-01, 465). */
const TODAY = ['table/session-fill-table', 'table/session-fill-table-goal']

/** Figures in a card: no light lines, rows of 37 (owner, 2027-01-01, 449 a and 450 a). */
const PLAIN_FIGURES = [
  'card/retention-gender-table-45',
  'table/retention-gender-table',
  'card/comparison-summary-table-101',
  'table/comparison-summary-table-sortable',
  'card/year-by-year-table-215',
  'table/cancellation-analysis',
  'card/waitlist-analysis-535',
  'table/session-breakdown-table',
  'table/weekly-delta-table',
]

/** Heat maps: figures whose cells bring their own colour. */
const HEAT_MAPS = [
  'card/session-availability-703',
  'chip/session-availability-waitlist-pills',
  'legend/session-bunk-heatmap',
  'legend/staff-cabin-analysis',
]

describe('a list of people or sessions has no lines and gets air', () => {
  it.each(LISTS)('%s', (file) => {
    const tables = tablesIn(file)
    expect(tables.length).toBeGreaterThan(0)
    for (const table of tables) expect(shapeOfTable(table)).toEqual(AIRY_LIST_SHAPE)
  })
})

describe('a table of figures has light lines and close rows', () => {
  it.each(FIGURES)('%s', (file) => {
    const tables = tablesIn(file)
    expect(tables.length).toBeGreaterThan(0)
    for (const table of tables) {
      // Forecast's closing table is its grand total alone: the green band, with no head and no row
      if (table.querySelector('thead') === null) {
        for (const cell of table.querySelectorAll('td'))
          expect(cell).toHaveClass(...KIT_BAND.split(' '))
      } else {
        expect(shapeOfTable(table)).toEqual(FIGURES_SHAPE)
      }
    }
  })
})

describe("Today's table of figures has no lines, rows of 31 and room where a line stood (465)", () => {
  it.each(TODAY)('%s', (file) => {
    for (const table of tablesIn(file)) {
      expect(table.querySelectorAll('.border-l')).toHaveLength(0)
      const { greyHeads, close, airy } = shapeOfTable(table)
      expect({ greyHeads, close, airy }).toEqual({ greyHeads: 'all', close: 'all', airy: 'none' })
      const heads = [...table.querySelectorAll('thead th')]
      const fill = heads.findIndex((head) => head.textContent === 'Fill')
      expect(heads[fill]).toHaveClass('pl-6')
      expect(heads.at(-1)).toHaveClass('pl-6')
      const places = heads.find((head) => head.textContent === 'Open places')
      if (places) expect(places).toHaveClass('pl-6')
      for (const row of table.querySelectorAll('tbody tr')) {
        if (row.children.length === heads.length) {
          expect(row.children[fill]).toHaveClass('pl-6')
          expect(row.lastElementChild).toHaveClass('pl-6')
        }
        // "goal not set yet" starts where the bars start
        for (const words of row.querySelectorAll('td[colspan="3"]:not(:first-child)'))
          expect(words).toHaveClass('pl-[76px]')
      }
    }
  })
})

describe('figures in a card have no light line and rows of 37, and keep the grey head', () => {
  it.each(PLAIN_FIGURES)('%s', (file) => {
    const tables = tablesIn(file)
    expect(tables.length).toBeGreaterThan(0)
    for (const table of tables) {
      const { greyHeads, close, airy } = shapeOfTable(table)
      expect({ greyHeads, close, airy }).toEqual({ greyHeads: 'all', close: 'none', airy: 'all' })
      // Any line left is the firm one a group of columns starts on
      for (const cell of table.querySelectorAll('td.border-l, th.border-l'))
        expect(cell).toHaveClass(...KIT_RULE_GROUP.split(' '))
    }
  })
  it.each([
    ['table/cancellation-analysis', 2],
    ['card/waitlist-analysis-535', 2],
  ])('%s keeps its firm lines', (file, groups) => {
    for (const row of tablesIn(file).flatMap((table) => [...table.querySelectorAll('tr')]))
      expect(row.querySelectorAll('.border-l')).toHaveLength(groups)
  })
  it('Year by year keeps the firm line before each group of columns', () => {
    for (const table of tablesIn('card/year-by-year-table-215')) {
      const groups = table.querySelectorAll('thead tr:first-child th').length - 1
      expect(groups).toBeGreaterThan(0)
      for (const row of table.querySelectorAll('tr'))
        expect(row.querySelectorAll('.border-l')).toHaveLength(groups)
    }
  })
})

describe('a header row is 33 high: 8px over and under one line of 16', () => {
  it.each([
    'table/session-details-table',
    'chip/session-details-table-retired-row',
    ...PLAIN_FIGURES,
    'table/drill-down-modal',
    ...HEAT_MAPS,
  ])('%s', (file) => {
    const heads = tablesIn(file).flatMap((table) => [
      ...table.querySelectorAll('thead th:not([aria-hidden="true"])'),
    ])
    expect(heads.length).toBeGreaterThan(0)
    for (const head of heads) expect(head).toHaveClass('py-2', 'leading-4', 'align-middle')
  })
})

describe('the letters of a head stand in its middle', () => {
  // owner, 2027-01-01, on Today and on the pages he did not approve: "not valigned center"
  const LEVEL = [
    'table/session-details-table',
    'chip/session-details-table-retired-row',
    ...PLAIN_FIGURES,
    'table/session-fill-table',
    'table/session-fill-table-goal',
    'table/drill-down-modal',
    ...HEAT_MAPS,
  ]
  // The pages he approved exactly as built (the camper list isn't one: he said nothing, and its note mark stood level)
  const AS_BUILT = [
    'table/audit-log-tab',
    'chip/scenario-comparison-page-changes',
    'table/day1-page',
    'table/forecast-page',
    'table/lodging-aliases-panel',
  ]
  const headsIn = (file: string) =>
    tablesIn(file).flatMap((table) => [
      ...table.querySelectorAll('thead th:not([aria-hidden="true"])'),
    ])
  it.each(LEVEL)('%s', (file) => {
    const heads = headsIn(file)
    expect(heads.length).toBeGreaterThan(0)
    for (const head of heads) {
      expect(head).toHaveClass('leading-4')
      expect(head).not.toHaveClass('leading-tight')
    }
  })
  it.each(AS_BUILT)('%s stays as he approved it', (file) => {
    const heads = headsIn(file)
    expect(heads.length).toBeGreaterThan(0)
    for (const head of heads) expect(head).toHaveClass('leading-tight')
  })
  it.each(['table/cancellation-analysis', 'card/waitlist-analysis-535'])(
    '%s: a head with an icon stands on the line of the others',
    (file) => {
      const marked = headsIn(file).filter((head) => head.querySelector('svg'))
      expect(marked.length).toBeGreaterThan(0)
      // An inline box hangs by its icon, 2px over the words beside it; a block fills the line
      for (const head of marked) expect(head.firstElementChild).not.toHaveClass('inline-flex')
    }
  )
})

describe("a table in a card starts on the edge of the page's other cards, and ends on the card's own line", () => {
  const IN_CARDS = [
    'table/session-details-table',
    'card/comparison-summary-table-101',
    'table/comparison-summary-table-sortable',
    'card/retention-gender-table-45',
    'card/year-by-year-table-215',
    'table/cancellation-analysis',
    'card/waitlist-analysis-535',
    'table/weekly-delta-table',
    'table/session-breakdown-table',
  ]
  it.each(IN_CARDS)('%s: its words start 16px in', (file) => {
    for (const table of tablesIn(file))
      for (const row of table.querySelectorAll('thead tr:last-child, tbody tr')) {
        expect(row.firstElementChild).toHaveClass('first:pl-4')
        expect(row.lastElementChild).toHaveClass('last:pr-4')
      }
  })
  it.each([
    'card/comparison-summary-table-101',
    'table/cancellation-analysis',
    'card/waitlist-analysis-535',
    'table/weekly-delta-table',
  ])('%s: no line of its own under the last row', (file) => {
    for (const table of tablesIn(file))
      expect(table.querySelector('tbody')).toHaveClass('[&>tr:last-child>*]:border-b-0')
  })
})

describe("Today's session fill has room for a full session's 100%", () => {
  it.each(['table/session-fill-table', 'table/session-fill-table-goal'])('%s', (file) => {
    const percents = tablesIn(file).flatMap((table) =>
      [...table.querySelectorAll('tbody td')].filter((cell) => /^\d+%$/.test(cell.textContent))
    )
    expect(percents.length).toBeGreaterThan(0)
    // 48px wide with 34px of words: 8 at the right, as every figure, and 4 at the left
    for (const cell of percents) expect(cell).toHaveClass('pl-1')
  })
})

describe('Availability: the gap between the girls and the boys is white, and Session stands in the middle', () => {
  it.each(['card/session-availability-703', 'chip/session-availability-waitlist-pills'])(
    '%s',
    (file) => {
      const sessions = tablesIn(file).filter((table) => table.querySelector('th[aria-hidden]'))
      expect(sessions.length).toBeGreaterThan(0)
      for (const table of sessions) {
        expect(table.querySelector('th[aria-hidden]')).not.toHaveClass('bg-muted')
        const first = table.querySelector('thead th')
        expect(first).toHaveClass('align-middle')
        expect(first).not.toHaveClass('align-bottom')
      }
    }
  )
})

describe("Bunk Analysis never breaks a cabin's name", () => {
  it('legend/session-bunk-heatmap', () => {
    for (const head of tablesIn('legend/session-bunk-heatmap').flatMap((table) => [
      ...table.querySelectorAll('thead th:not(:empty)'),
    ])) {
      expect(head).toHaveClass('whitespace-nowrap')
      expect(head).not.toHaveClass('whitespace-normal')
    }
  })
})

describe('Year by year ends on its note, with the one line over it', () => {
  it('card/year-by-year-table-215', () => {
    for (const table of tablesIn('card/year-by-year-table-215'))
      expect(table.querySelector('tbody')).toHaveClass('[&>tr:last-child>*]:border-b-0')
  })
})

describe('a heat map is figures too, in its own colours', () => {
  it.each(HEAT_MAPS)('%s', (file) => {
    const tables = tablesIn(file)
    expect(tables.length).toBeGreaterThan(0)
    for (const table of tables) {
      const { lines, airy } = shapeOfTable(table)
      expect({ lines, airy }).toEqual({ lines: 'all', airy: 'all' })
      for (const head of table.querySelectorAll('thead th:not([aria-hidden="true"])'))
        expect(head.className).toMatch(
          /(^| )bg-(muted|pink-50|blue-50|purple-50|teal-50)(\/50)?( |$)/
        )
    }
  })
})

describe("Availability's rows are all one height, a waitlist's pill in them or not", () => {
  it.each(['card/session-availability-703', 'chip/session-availability-waitlist-pills'])(
    '%s',
    (file) => {
      const rows = tablesIn(file).flatMap((table) => [...table.querySelectorAll('tbody tr')])
      expect(rows.length).toBeGreaterThan(0)
      for (const row of rows) expect(row).toHaveClass('h-[35px]')
    }
  )
})

describe('a row lights up only when a click opens it', () => {
  it.each([...LISTS, ...FIGURES, ...PLAIN_FIGURES])('%s', (file) => {
    for (const table of tablesIn(file))
      expect(litRows([...table.querySelectorAll('tbody tr')])).toEqual([])
  })
})

describe('a short cell stands at the middle of a row with two lines, as it always did', () => {
  // The Audit Log's cells always stood at the top
  const LEVEL = [...LISTS, ...FIGURES, ...TODAY, ...PLAIN_FIGURES, ...HEAT_MAPS].filter(
    (file) => !file.includes('audit-log')
  )
  it.each(LEVEL)('%s', (file) => {
    for (const table of tablesIn(file)) expect(unlevelRows(table)).toEqual([])
  })
})

describe('figures stand digit under digit', () => {
  it.each([...LISTS, ...FIGURES, ...PLAIN_FIGURES, ...HEAT_MAPS])('%s', (file) => {
    for (const table of tablesIn(file)) expect(table).toHaveClass('tabular-nums')
  })
})

describe('the pinned names of a heat map keep an edge over what scrolls under them', () => {
  it.each(HEAT_MAPS)('%s', (file) => {
    for (const table of tablesIn(file)) {
      const pinned = [...table.querySelectorAll('.sticky.left-0')]
      expect(pinned.length).toBeGreaterThan(0)
      for (const cell of pinned) expect(cell).toHaveClass('border-r')
    }
  })
})

it("Staff Analysis' pinned Overall lets no cell show through: its colour lies over the card's own fill", () => {
  const cells = tablesIn('legend/staff-cabin-analysis').flatMap((table) => [
    ...table.querySelectorAll('tbody .sticky.right-0'),
  ])
  expect(cells.length).toBeGreaterThan(0)
  for (const cell of cells) {
    expect(cell).toHaveClass(CELL_BG)
    // A second fill of its own would take the card's place
    expect(cell.className).not.toMatch(/(^| )bg-(red|amber|emerald)-/)
    const [, wash] = /(?:^| )from-(\S+)/.exec(cell.className) ?? []
    expect(wash).toMatch(/^(red-600|amber-500|emerald-600)\/80$/)
    expect(cell).toHaveClass(`to-${wash}`)
  }
})

describe("Today's session fill never cuts a line of words", () => {
  it.each(['table/session-fill-table', 'table/session-fill-table-goal'])('%s', (file) => {
    const lines = tablesIn(file).flatMap((table) => [
      ...table.querySelectorAll('td.text-muted-foreground[colspan]'),
    ])
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) expect(line).not.toHaveClass('overflow-hidden')
  })
})

describe("a heat map reaches its card's edges (owner, 2027-01-01, 463 a)", () => {
  const boxOf = (file: string) => {
    const box = document.createElement('div')
    box.innerHTML = readFileSync(join(FIXTURE_ROOT, `${file}.html`), 'utf-8')
    return box
  }
  it.each(HEAT_MAPS)(
    '%s: its names stand 16px in, its last box of colour ends at the edge',
    (file) => {
      for (const row of tablesIn(file).flatMap((table) => [...table.querySelectorAll('tr')])) {
        const name = row.firstElementChild
        // Availability's second heading row starts with the grades: Session spans both
        if (name?.classList.contains('sticky')) expect(name).toHaveClass('first:pl-4')
        expect(row.lastElementChild).not.toHaveClass('last:pr-4')
      }
    }
  )
  it.each(HEAT_MAPS)('%s: one line under the last row, brought by what follows', (file) => {
    for (const table of tablesIn(file)) {
      const body = table.querySelector('tbody')
      // Side by side, the shorter of two tables closes with its own line
      if (!table.closest('.grid')) expect(body).toHaveClass('[&>tr:last-child>*]:border-b-0')
    }
    const keys = [...boxOf(file).querySelectorAll('[data-tour$="legend"]')]
    for (const key of keys) expect(key).toHaveClass('border-t', 'px-4', 'py-2.5')
  })
})
