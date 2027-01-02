import { describe, expect, it } from 'vitest'

import {
  CELL_BG,
  GROUP_ROW,
  GROUP_ROW_BAND,
  HH_TABLE,
  HH_TH,
  HH_TH_NUM,
  KIT_BAND,
  KIT_BAND_EDGE,
  KIT_RULE,
  KIT_RULE_GROUP,
  TABLE,
  TABLE_CARD,
  TD,
  TFOOT_CELL,
  TH,
  TH_GREY,
} from './kitStyles'
import { KIT_BODY } from './tokens'
import {
  TABLE_LOOK,
  airy,
  cardEdge,
  heatInCard,
  inCard,
  levelHead,
  narrowSides,
  noLines,
  roomy,
  startsGroup,
} from './tableLooks'

const GRID_LOOKS = ['permissionsGrid']
const looks = Object.entries(TABLE_LOOK) as Array<[string, Record<string, string>]>

describe('TABLE_LOOK shape', () => {
  it('has the 12 looks', () => {
    expect(looks).toHaveLength(12)
  })

  it('a page has no look of its own once it wears one of the two', () => {
    const gone = [
      'grid',
      'users',
      'roster',
      'sheets',
      'populate',
      'lodgingStatus',
      'rolesMatrix',
      'requestGrid',
      'report',
      'reportTight',
      'drillDown',
      'reportCompact',
      'retentionGender',
      'yearGrid',
      'forecast',
      'heatmap',
      'heatmapStaff',
      'availability',
      'reportMid',
      'scenarioChanges',
      'lodging',
      'audit',
    ]
    expect(gone.filter((name) => name in TABLE_LOOK)).toEqual([])
  })

  it('every table look has table, th and td; every grid look has head and row', () => {
    for (const [name, look] of looks) {
      const need = GRID_LOOKS.includes(name) ? ['head', 'row'] : ['table', 'th', 'td']
      for (const slot of need) expect(look[slot], `${name}.${slot}`).toBeTruthy()
      for (const [slot, value] of Object.entries(look)) {
        expect(typeof value, `${name}.${slot}`).toBe('string')
        expect(value.length, `${name}.${slot}`).toBeGreaterThan(0)
      }
    }
  })
})

describe('derived Camperships looks are built from the kit grid', () => {
  const ruled = TABLE_LOOK.ruled
  it('ruled', () => {
    expect(ruled.th).toBe(TH)
    expect(ruled.thNum).toBe(TH.replace('text-left', 'text-right'))
    expect(ruled.thMid).toBe(TH.replace('text-left', 'text-center'))
    expect(ruled.thGroup).toBe(TH.replace(KIT_RULE, KIT_RULE_GROUP))
    expect(ruled.td).toBe(
      `${TD.replace('align-top', 'align-middle').replace('overflow-hidden ', '')} whitespace-nowrap`
    )
    expect(ruled.footNum).toBe(`${TFOOT_CELL} text-right tabular-nums`)
    expect(ruled.footGroupNum).toBe(ruled.footNum.replace(KIT_RULE, KIT_RULE_GROUP))
    expect(ruled.tdGroupNum).toBe(ruled.tdNum.replace(KIT_RULE, KIT_RULE_GROUP))
    expect(ruled.wrap).toBe(`${TABLE_CARD} mt-1.5`)
    expect(ruled.tableFit).toBe(ruled.table.replace('w-full', 'w-auto'))
  })

  it('compact, decision, household, compare', () => {
    expect(TABLE_LOOK.compact.totalCell).toContain(KIT_BAND)
    expect(TABLE_LOOK.compact.totalCell).toContain(KIT_BAND_EDGE)
    expect(TABLE_LOOK.decision.th).toBe(HH_TH)
    expect(TABLE_LOOK.household.th).toBe(HH_TH)
    expect(TABLE_LOOK.household.cardTable).toBe(`${HH_TABLE} w-full`)
    expect(TABLE_LOOK.household.thForm).toBe(
      `${HH_TH_NUM.replace('whitespace-nowrap', 'whitespace-normal')} leading-tight align-bottom`
    )
    expect(TABLE_LOOK.compare.table).toBe(
      `${KIT_BODY} w-full table-fixed border-separate border-spacing-0 tabular-nums`
    )
    expect(TABLE_LOOK.history.th).toBe(`${TH} whitespace-nowrap sticky top-0 z-30`)
    expect(TABLE_LOOK.history.thMoney).toBe(
      `${TH.replace('text-left', 'text-right')} whitespace-nowrap sticky top-0 z-30`
    )
  })
})

describe('carried over from the modules that held these strings', () => {
  const ALIGN = /\btext-(left|right|center)\b/g

  it('the ruled header aliases the kit TH (scenarioStyles: GROUP_HEAD)', () => {
    expect(TABLE_LOOK.ruled.thNum).toMatch(/\btext-right\b/)
    expect(TABLE_LOOK.ruled.thNum).toBe(TH.replace('text-left', 'text-right'))
    expect(TABLE_LOOK.ruled.thGroupHead).toBe(
      TABLE_LOOK.ruled.thGroupMid.replace(TH_GREY, 'text-foreground')
    )
    expect(TABLE_LOOK.ruled.thGroupHead).toContain('text-foreground')
  })

  it('one text-align per class string in the ruled and history headers', () => {
    for (const s of [TABLE_LOOK.ruled.th, TABLE_LOOK.ruled.thNum, TABLE_LOOK.history.thMoney]) {
      expect([...s.matchAll(ALIGN)].length).toBeLessThanOrEqual(1)
    }
  })
})

/** The strings each look's table, th and td (head and row for a grid) must equal. */
const PINNED: Array<[string, string, string, string]> = [
  [
    'sideTable',
    'text-foreground border-collapse text-[12.5px]',
    'px-1.5 py-0.5 whitespace-nowrap text-table-head border-border border-b text-[11.5px] font-medium text-right',
    'px-1.5 py-0.5 whitespace-nowrap text-right tabular-nums',
  ],
  [
    'share',
    'mt-1.5 w-full border-collapse text-[13px]',
    'text-table-head border-border border-b px-1.5 py-1 text-left text-xs font-semibold',
    'border-border border-b px-1.5 py-1',
  ],
  [
    'decision',
    'w-full border-collapse text-[13px]',
    'text-table-head border-border border-b px-2 py-1 text-left text-xs font-semibold whitespace-nowrap',
    'border-border border-b px-2 py-1.5 align-middle whitespace-nowrap',
  ],
  [
    'household',
    `${HH_TABLE.replace('border-collapse', 'border-separate')} border-spacing-0 w-full`,
    'text-table-head border-border border-b px-2 py-1 text-left text-xs font-semibold whitespace-nowrap',
    'border-border border-b px-2 py-[5px] align-middle whitespace-nowrap',
  ],
  [
    'settings',
    'border-separate border-spacing-0 text-sm',
    TH.replace(' whitespace-nowrap', ' align-bottom').replace('px-2', 'px-1.5'),
    'border-border border-b px-1.5 py-1.5 text-left',
  ],
  [
    'compact',
    'w-full table-fixed border-separate border-spacing-0 text-[12.5px] leading-[18px]',
    `bg-muted text-table-head border-border border-b px-2 py-[3px] text-left text-xs leading-tight font-semibold whitespace-nowrap ${KIT_RULE} first:border-l-0`,
    `border-border overflow-hidden border-b px-2 py-[3px] align-top text-ellipsis whitespace-nowrap ${KIT_RULE} first:border-l-0`,
  ],
  ['history', TABLE, `${TH} whitespace-nowrap sticky top-0 z-30`, `${TD} whitespace-nowrap`],
  [
    'compare',
    `${KIT_BODY} w-full table-fixed border-separate border-spacing-0 tabular-nums`,
    `${TH} sticky left-0 z-10`,
    `${TD.replace('align-top', 'align-middle')} text-right whitespace-nowrap`,
  ],
  [
    'ruled',
    'w-full border-separate border-spacing-0 text-sm',
    TH,
    `${TD.replace('align-top', 'align-middle').replace('overflow-hidden ', '')} whitespace-nowrap`,
  ],
]

describe('TABLE_LOOK pins each look', () => {
  it.each(PINNED)("%s's table, th and td", (name, table, th, td) => {
    const look = TABLE_LOOK[name as keyof typeof TABLE_LOOK] as Record<string, string>
    expect(look['table']).toBe(table)
    expect(look['th']).toBe(th)
    expect(look['td']).toBe(td)
  })

  it('figures is the kit grid itself, so Camperships and the debug pages read as one', () => {
    const { figures } = TABLE_LOOK
    expect(figures.frame).toBe(TABLE_CARD)
    expect(figures.th).toBe(TH)
    expect(figures.thNum).toBe(TH.replace('text-left', 'text-right'))
    expect(figures.td).toBe(`${TD} ${CELL_BG} whitespace-nowrap`)
    expect(figures.tdNum).toBe(`${figures.td} text-right`)
    expect(figures.groupCell).toBe(GROUP_ROW)
    expect(Object.values(figures).join(' ')).not.toMatch(/\b(gray|bark|parchment|stone|white)\b/)
  })

  it("a donut's legend blends into its card: no fill, no lines between columns or rows", () => {
    // owner, 2027-01-01: "they're supposed to blend into the graph as the legend"
    for (const [slot, value] of Object.entries(TABLE_LOOK.sideTable)) {
      expect(value, slot).not.toMatch(/(^| )bg-/)
      expect(value, slot).not.toMatch(/(^| )border-l/)
      if (slot.startsWith('td')) expect(value, slot).not.toMatch(/(^| )border-/)
    }
  })

  it('pins the div grid', () => {
    expect(TABLE_LOOK.permissionsGrid.head).toBe(
      'text-table-head border border-transparent px-4 text-[11px] font-bold tracking-wider uppercase'
    )
    expect(TABLE_LOOK.permissionsGrid.row).toBe('px-4 py-2.5')
  })
})

/** The two looks every table outside Camperships wears (owner, 2026-12-31, question 359). */
describe('the two looks', () => {
  const { figures, list } = TABLE_LOOK
  const cells = (look: Readonly<Record<string, string>>, start: string) =>
    Object.entries(look).filter(([slot]) => new RegExp(`^${start}([A-Z]|$)`).test(slot))

  it('figures has a light line between columns on every head and cell, list has none', () => {
    for (const [slot, value] of [...cells(figures, 'th'), ...cells(figures, 'td')])
      expect(value, `figures.${slot}`).toContain(KIT_RULE)
    for (const [slot, value] of Object.entries(list)) {
      expect(value, `list.${slot}`).not.toContain(KIT_RULE)
      expect(value, `list.${slot}`).not.toMatch(/\bborder-l\b/)
    }
  })

  it('both have the grey head, never a white one', () => {
    for (const look of [figures, list])
      for (const [slot, value] of cells(look, 'th')) {
        // Availability's girls' and boys' grades bring their own colour, never white
        if (slot === 'thTint') continue
        expect(value, slot).toMatch(/(^| )bg-muted( |$)/)
        expect(value, slot).not.toMatch(/\bbg-(card|white)\b/)
      }
  })

  it('both have the same slots, so a table can change its mind in one word', () => {
    expect(Object.keys(list)).toEqual(Object.keys(figures))
  })

  it('a row that heads or totals a block is the one green band in both', () => {
    for (const look of [figures, list]) {
      expect(look.groupCell).toContain(GROUP_ROW_BAND)
      expect(look.totalCell).toContain(`${KIT_BAND} ${KIT_BAND_EDGE}`)
    }
  })

  it('air is 8px over and under a body cell in place of 5, and touches nothing else', () => {
    for (const look of [figures, list]) {
      const aired = airy(look)
      expect(Object.keys(aired)).toEqual(Object.keys(look))
      for (const [slot, value] of Object.entries(look) as Array<[keyof typeof look, string]>) {
        if (!/^td([A-Z]|$)/.test(slot) || !value.includes('py-[5px]')) {
          expect(aired[slot], slot).toBe(value)
          continue
        }
        expect(aired[slot], slot).toBe(value.replace('py-[5px]', 'py-2'))
      }
      expect(aired.td).toContain('py-2')
    }
  })

  it('a cell that brings its own fill is the middle cell without the white one, and a head likewise', () => {
    for (const look of [figures, list]) {
      expect(look.tdTint).toBe(look.tdMid.replace(` ${CELL_BG}`, ''))
      expect(look.tdTint).not.toMatch(/\bbg-/)
      expect(look.thTint).toBe(look.thMid.replace('bg-muted ', ''))
      expect(look.thTint).not.toMatch(/\bbg-/)
      expect(look.totalNum).toBe(`${look.totalCell} text-right`)
    }
  })

  it('the first column of a group takes the firmer line, in a look without light lines too', () => {
    for (const slot of ['th', 'thNum', 'td', 'tdNum', 'tdTint', 'totalNum'] as const) {
      expect(startsGroup(figures[slot]), slot).toBe(figures[slot].replace(KIT_RULE, KIT_RULE_GROUP))
      expect(startsGroup(figures[slot])).not.toContain(KIT_RULE)
      // owner, 2027-01-01 (449 a): no lines, only the firm ones between groups
      expect(startsGroup(list[slot])).toBe(`${list[slot]} ${KIT_RULE_GROUP}`)
    }
  })

  it('roomy is 8px over and under every cell, total and head, a head one line of 16px in its middle', () => {
    // owner, 2027-01-01 (450 a): rows of 37 and header rows of 33, the line under them counted
    for (const look of [figures, list, noLines(figures), narrowSides(figures, 'px-1')]) {
      const open = roomy(look)
      expect(Object.keys(open)).toEqual(Object.keys(look))
      for (const [slot, value] of Object.entries(look) as Array<[keyof typeof look, string]>) {
        if (/^(th([A-Z]|$)|rowHead)/.test(slot)) {
          for (const c of [' py-2 ', ' leading-4 ', ' align-middle '])
            expect(` ${open[slot]} `, slot).toContain(c)
          expect(open[slot], slot).not.toMatch(/py-\[5px\]|leading-tight|align-bottom/)
        } else if (/^(td|total)/.test(slot)) {
          expect(open[slot], slot).toBe(value.replace('py-[5px]', 'py-2'))
        } else expect(open[slot], slot).toBe(value)
      }
      expect(open.totalNum).toContain(' py-2 ')
      expect(open.tdTint).toContain(' py-2 ')
    }
  })

  it('a table in a card: no light lines, roomy, on the edge of its card, and one line under it only if words follow', () => {
    for (const look of [figures, list, narrowSides(figures, 'px-1')]) {
      const carded = inCard(look)
      const plain = cardEdge(roomy(noLines(look)))
      expect(Object.keys(carded)).toEqual(Object.keys(look))
      for (const [slot, value] of Object.entries(plain) as Array<[keyof typeof look, string]>)
        if (slot !== 'notes' && slot !== 'footBar') expect(carded[slot], slot).toBe(value)
      // The line comes with the words under it, whole width, 10px over and under them; no words, no line
      for (const slot of ['notes', 'footBar'] as const) {
        expect(` ${carded[slot]} `, slot).toContain(' border-border border-t ')
        expect(` ${carded[slot]} `, slot).toContain(' px-4 ')
        expect(` ${carded[slot]} `, slot).toContain(' py-2.5 ')
      }
      expect(carded.notes).toContain('empty:hidden')
      // A note's own line and room would be a second one
      for (const c of ['[&>*]:mt-0', '[&>*]:border-t-0', '[&>*]:pt-0'])
        expect(carded.notes).toContain(c)
    }
  })

  it('a heat map in a card: to its edges, its names 16px in and its boxes of colour up to the end', () => {
    const look = heatInCard(TABLE_LOOK.figures)
    for (const slot of ['th', 'rowHead', 'tdTint', 'tdMid'] as const) {
      expect(look[slot]).toContain('first:pl-4')
      expect(look[slot]).not.toContain('last:pr-4')
      expect(look[slot]).toContain('py-2')
      expect(look[slot]).toContain(KIT_RULE)
    }
    expect(look.titleBar).toContain('px-4')
    expect(look.titleBar).toContain('h-[46px]')
  })
  it("a tinted head of a heat map is never its table's first column, so its word stands in the middle", () => {
    expect(heatInCard(TABLE_LOOK.figures).thTint).not.toContain('first:pl-4')
  })
  it('a heat map holds its names at the left and its overall at the right, with one line beside the names', () => {
    const look = heatInCard(TABLE_LOOK.figures)
    // Under the page's own tabs (z-10), which stay at the top while the page scrolls
    expect(look.pin).toBe('sticky left-0 z-[1] border-r [&+*]:border-l-0')
    expect(look.pinEnd).toBe('sticky right-0 z-[1]')
  })
  it('the title over a table, and the notes under it, stand on the same edge as its first column', () => {
    expect(figures.titleBar).toContain(' px-2 ')
    expect(figures.notes).toContain('px-2')
    expect(list.titleBar).toContain(' px-3 ')
    expect(list.notes).toContain('px-3')
    for (const look of [figures, list]) expect(look.titleBar).toContain('border-b')
  })

  it("on the card's own edge, the title, the notes and the two end columns stand 16px in, and nothing else moves", () => {
    for (const look of [
      figures,
      list,
      noLines(figures),
      airy(list),
      narrowSides(figures, 'px-1'),
    ]) {
      const edged = cardEdge(look)
      expect(Object.keys(edged)).toEqual(Object.keys(look))
      for (const slot of ['titleBar', 'notes', 'footBar', 'groupCell'] as const) {
        expect(edged[slot], slot).toMatch(/(^| )px-4( |$)/)
        expect(edged[slot], slot).not.toMatch(/(^| )px-[^4]/)
      }
      for (const slot of [
        'th',
        'thNum',
        'rowHead',
        'td',
        'tdNum',
        'tdWrap',
        'totalCell',
      ] as const) {
        expect(edged[slot], slot).toMatch(/ first:pl-4 last:pr-4( |$)/)
        expect(edged[slot], slot).not.toMatch(/first:pl-[^4]|last:pr-[^4]/)
      }
      for (const slot of ['frame', 'table', 'tableHeat', 'tdBare', 'bodyEnd', 'pin'] as const)
        expect(edged[slot], slot).toBe(look[slot])
    }
  })

  it("a level head is the kit's own, one pixel taller over its letters, and touches nothing else", () => {
    // owner, 2027-01-01: "not valigned center". A 15px line leaves 8px over the letters and 9 under them
    for (const look of [figures, list, noLines(figures), narrowSides(figures, 'px-1')]) {
      const level = levelHead(look)
      expect(Object.keys(level)).toEqual(Object.keys(look))
      for (const [slot, value] of Object.entries(look) as Array<[keyof typeof look, string]>) {
        const isHead = /^th([A-Z]|$)/.test(slot)
        expect(level[slot], slot).toBe(isHead ? value.replace('leading-tight', 'leading-4') : value)
        if (isHead) expect(level[slot], slot).toContain(' leading-4 ')
      }
    }
  })

  it('figures without lines drop them from every head, cell and total, and nothing else', () => {
    const plain = noLines(figures)
    expect(Object.keys(plain)).toEqual(Object.keys(figures))
    for (const [slot, value] of Object.entries(figures) as Array<[keyof typeof figures, string]>) {
      expect(plain[slot], slot).toBe(value.replace(` ${KIT_RULE} first:border-l-0`, ''))
      expect(plain[slot], slot).not.toMatch(/\bborder-l\b/)
    }
    // The grey head and the line under each row stay
    expect(plain.th).toContain('bg-muted')
    expect(plain.td).toContain('border-b')
  })

  it('narrow sides change the side padding of every head, cell and total, and nothing else', () => {
    for (const look of [figures, list]) {
      const narrow = narrowSides(look, 'px-1')
      expect(narrow.titleBar).toBe(look.titleBar)
      expect(Object.keys(narrow)).toEqual(Object.keys(look))
      for (const [slot, value] of Object.entries(look) as Array<[keyof typeof look, string]>)
        if (slot !== 'titleBar')
          expect(narrow[slot], slot).toBe(value.replace(/(^| )px-2(?= |$)/, '$1px-1'))
      expect(narrow.thNum).toContain(' px-1 ')
      expect(narrow.totalNum).toContain(' px-1 ')
    }
  })

  it('a cell sets each of its properties once', () => {
    const ONCE = [
      /(?:^| )align-\w+/g,
      /(?:^| )whitespace-\w+/g,
      /(?:^| )text-(?:left|right|center)/g,
      /(?:^| )py-\S+/g,
      /(?:^| )bg-(?!linear)\S+/g,
    ]
    for (const look of [
      figures,
      list,
      airy(figures),
      airy(list),
      cardEdge(list),
      roomy(figures),
      inCard(figures),
      inCard(list),
    ])
      for (const [slot, value] of [...cells(look, 'th'), ...cells(look, 'td')])
        for (const once of ONCE)
          expect([...value.matchAll(once)].length, `${slot}: ${value}`).toBeLessThanOrEqual(1)
  })
})
