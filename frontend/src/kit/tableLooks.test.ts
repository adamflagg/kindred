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
import { TD_LABEL, TH_LABEL } from './reportStyles'
import { KIT_BODY } from './tokens'
import { TABLE_LOOK, airy } from './tableLooks'

const GRID_LOOKS = ['permissionsGrid']
const looks = Object.entries(TABLE_LOOK) as Array<[string, Record<string, string>]>

describe('TABLE_LOOK shape', () => {
  it('has the 26 looks', () => {
    expect(looks).toHaveLength(26)
  })

  it('a page outside Analytics has no look of its own once it wears one of the two', () => {
    const gone = [
      'grid',
      'users',
      'roster',
      'sheets',
      'populate',
      'lodgingStatus',
      'rolesMatrix',
      'requestGrid',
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

  it('compact, decision, household, compare, reportMid', () => {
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
    expect(TABLE_LOOK.reportMid.table).toBe(TABLE)
    expect(TABLE_LOOK.reportMid.th).toBe(TH_LABEL)
    expect(TABLE_LOOK.reportMid.td).toBe(
      TD_LABEL.replace('align-top', 'align-middle').replace('min-w-28 ', '')
    )
    expect(TABLE_LOOK.history.th).toBe(`${TH} whitespace-nowrap sticky top-0 z-30`)
    expect(TABLE_LOOK.history.thMoney).toBe(
      `${TH.replace('text-left', 'text-right')} whitespace-nowrap sticky top-0 z-30`
    )
  })
})

describe('carried over from the modules that held these strings', () => {
  const ALIGN = /\btext-(left|right|center)\b/g
  const RAW_PALETTE =
    /\b(bg|text|border)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|forest|bark|berry|parchment)-\d|(?:white|black)\b)/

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

  it('the audit look is the Audit Log constants, with no raw palette colour', () => {
    const audit = TABLE_LOOK.audit
    expect(audit.wrap).toBe(
      'bg-card border-border shadow-lodge-sm overflow-hidden rounded-xl border'
    )
    expect(audit.th).toBe(
      'text-table-head border-border border-b px-3 py-2 text-left text-sm font-medium'
    )
    expect(audit.row).toBe(
      'border-border hover:bg-muted/30 border-b transition-colors last:border-0'
    )
    expect(audit.td).toBe('px-3 py-2.5 align-top')
    for (const s of Object.values(audit)) expect(s).not.toMatch(RAW_PALETTE)
  })
})

describe('card head bars and table frames (the rows handed over from plan 02)', () => {
  // Identifier-swap proof (INDEX R4) for the sites no capture fixture renders: SessionDetailsTable,
  // the ComparisonSummaryTable empty card, VelocityPage and CancellationVelocityPage.
  const HEAD_BAR = 'border-border border-b px-4 py-3'
  const HEAD_BAR_SPLIT = 'border-border flex items-center justify-between gap-3 border-b px-4 py-3'

  it('the head bar above a report card equals the literal its sites wrote', () => {
    expect(TABLE_LOOK.report.headBar).toBe(HEAD_BAR)
    expect(TABLE_LOOK.reportCompact.headBar).toBe(HEAD_BAR)
    expect(TABLE_LOOK.retentionGender.headBar).toBe(HEAD_BAR)
    expect(TABLE_LOOK.report.headBarSplit).toBe(HEAD_BAR_SPLIT)
    expect(TABLE_LOOK.reportTight.headBarSplit).toBe(HEAD_BAR_SPLIT)
  })

  it('the bare frames equal the literals their sites wrote', () => {
    expect(TABLE_LOOK.yearGrid.wrap).toBe('border-border overflow-x-auto rounded-xl border')
    expect(TABLE_LOOK.yearGrid.wrap).toBe(TABLE_LOOK.forecast.wrap)
    expect(TABLE_LOOK.compact.wrap).toBe(
      'bg-card border-border w-full overflow-hidden rounded-lg border'
    )
  })
})

/** The strings each look's table, th and td (head and row for a grid) must equal. */
const PINNED: Array<[string, string, string, string]> = [
  ['report', 'w-full text-sm', 'text-table-head px-4 py-3 font-medium', 'px-4 py-3'],
  [
    'reportTight',
    'w-full text-sm',
    'text-table-head px-1 py-3 font-medium whitespace-nowrap first:pl-4 last:pr-4',
    'px-1 py-3 first:pl-4 last:pr-4',
  ],
  [
    'drillDown',
    'w-full text-sm',
    'text-table-head hover:text-foreground px-4 py-3 text-left font-medium',
    'text-foreground px-4 py-3 whitespace-nowrap',
  ],
  ['reportCompact', 'w-full text-sm', 'px-4 py-2 text-left font-medium', 'px-4 py-2'],
  ['retentionGender', 'w-full text-sm', 'text-table-head px-4 py-2 font-medium', 'px-4 py-2'],
  [
    'sideTable',
    'text-foreground border-collapse text-[12.5px]',
    'px-1.5 py-0.5 whitespace-nowrap text-table-head border-border border-b text-[11.5px] font-medium text-right',
    'px-1.5 py-0.5 whitespace-nowrap text-right tabular-nums',
  ],
  [
    'yearGrid',
    'w-full border-collapse',
    'border-border border-b px-3 py-2 text-left text-xs font-semibold',
    'px-3 py-2 text-sm',
  ],
  [
    'forecast',
    'w-full border-collapse',
    'px-2 py-2 text-right text-xs font-semibold',
    'px-2 py-2 text-sm whitespace-nowrap',
  ],
  [
    'heatmap',
    'w-full border-separate border-spacing-0 text-xs',
    'text-table-head px-2 py-2 text-center font-medium',
    'min-w-[2.5rem] border border-border/50 px-2 py-2 text-center font-medium',
  ],
  [
    'heatmapStaff',
    'w-full border-separate border-spacing-0 text-xs',
    'text-table-head px-2 py-2 text-center font-medium',
    'border-border/50 min-w-[2.5rem] cursor-help border px-2 py-2 text-center',
  ],
  [
    'availability',
    'w-full border-separate border-spacing-0 text-xs',
    'text-table-head border-border border-b bg-pink-50/50 px-2 py-2 text-center font-medium dark:bg-pink-950/20',
    'border-border/50 min-w-[2.5rem] border px-2 py-2 text-center',
  ],
  [
    'scenarioChanges',
    'w-full text-sm',
    'text-table-head px-2 py-1.5 text-left text-xs font-semibold tracking-wider uppercase',
    'px-2 py-[7px]',
  ],
  ['lodging', 'w-full text-left text-sm', 'pb-2', 'py-1.5'],
  [
    'audit',
    'w-full table-fixed text-sm',
    'text-table-head border-border border-b px-3 py-2 text-left text-sm font-medium',
    'px-3 py-2.5 align-top',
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
  [
    'reportMid',
    TABLE,
    TH_LABEL,
    TD_LABEL.replace('align-top', 'align-middle').replace('min-w-28 ', ''),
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

  it('pins the div grid', () => {
    expect(TABLE_LOOK.permissionsGrid.head).toBe(
      'text-table-head border border-transparent px-4 text-[11px] font-bold tracking-wider uppercase'
    )
    expect(TABLE_LOOK.permissionsGrid.row).toBe('px-4 py-2.5')
  })
})

/** The two looks every table outside Analytics wears (owner, 2026-12-31, question 359). */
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

  it('a cell sets each of its properties once', () => {
    const ONCE = [
      /(?:^| )align-\w+/g,
      /(?:^| )whitespace-\w+/g,
      /(?:^| )text-(?:left|right|center)/g,
      /(?:^| )py-\S+/g,
      /(?:^| )bg-(?!linear)\S+/g,
    ]
    for (const look of [figures, list, airy(figures), airy(list)])
      for (const [slot, value] of [...cells(look, 'th'), ...cells(look, 'td')])
        for (const once of ONCE)
          expect([...value.matchAll(once)].length, `${slot}: ${value}`).toBeLessThanOrEqual(1)
  })
})
