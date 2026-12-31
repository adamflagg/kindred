/**
 * The type scale (spec §1.1): each role aliases its slice 1 constant, so the two cannot drift; the few new
 * strings are pinned to cs-type.css's measured values. Every raw palette colour has its dark: partner.
 */
import { describe, expect, it } from 'vitest'

import { TAB_NAV, TAB_PILL_ACTIVE, TAB_PILL_IDLE } from './kitStyles'
import { KIT_SEARCH_INPUT } from './DataTable'
import * as cs from './tokens'
import * as kit from './kitStyles'
import { PROVISIONAL_EXPORTS } from './registry'

const PALETTE = /(?<!dark:)\b(bg|text|border)-(red|amber|emerald|sky|purple|stone)-\d{2,3}\b/g

/** Names of string exports holding a palette colour with no dark: partner; a provisional export is skipped (kit capture). */
function unpairedTokens(
  entries: Iterable<readonly [string, unknown]>,
  skip: ReadonlySet<string>
): string[] {
  const out: string[] = []
  for (const [name, value] of entries) {
    if (typeof value !== 'string' || skip.has(name)) continue
    for (const [, prefix, colour] of value.matchAll(PALETTE)) {
      if (
        !new RegExp(`dark:${prefix ?? ''}-(${colour ?? ''}-|\\[[^\\]]*-${colour ?? ''}-)`).test(
          value
        )
      ) {
        out.push(name)
        break
      }
    }
  }
  return out
}

describe('unpairedTokens', () => {
  it('skips a provisional export, and only that one', () => {
    const entries = [
      ['KIT_X', 'bg-red-100'],
      ['KIT_Y', 'text-amber-700'],
    ] as const
    expect(unpairedTokens(entries, new Set(['KIT_X']))).toEqual(['KIT_Y'])
    expect(unpairedTokens(entries, new Set())).toEqual(['KIT_X', 'KIT_Y'])
  })
})

describe('tokens.ts aliases slice 1 (spec §1.1)', () => {
  it.each([
    ['KIT_TAB_ACTIVE', TAB_PILL_ACTIVE],
    ['KIT_TAB_IDLE', TAB_PILL_IDLE],
    ['KIT_TABBAR', TAB_NAV],
    ['KIT_SEARCH', KIT_SEARCH_INPUT],
    ['KIT_TH', kit.TH],
    ['KIT_TD', kit.TD],
    ['KIT_TFOOT', kit.TFOOT_CELL],
    ['KIT_TH_CARD', kit.HH_TH],
    ['KIT_TH_CARD_NUM', kit.HH_TH_NUM],
    ['KIT_TABLE_CARD', kit.HH_TABLE],
    ['KIT_TD_CARD', kit.HH_PANEL_TD],
    ['KIT_CARD', kit.HH_CARD],
    ['KIT_MUTED', kit.HH_NOTE],
    ['KIT_META', kit.HH_LOCK],
    ['KIT_BTN_SM', kit.HH_DETAILS_BUTTON],
    ['KIT_AMBER_NOTE', kit.HH_AMBER_NOTE],
    ['KIT_BADGE_AMBER', kit.STRIP_BADGE.amber],
    ['KIT_SCROLL_BOX', kit.SCROLL_BOX],
    ['KIT_DETAIL_ROW', kit.DETAIL_ROW],
    ['KIT_DETAIL_LINE', kit.DETAIL_LINE],
    ['KIT_ROW_HIGHLIGHT', kit.ROW_HIGHLIGHT],
    ['KIT_HIGHLIGHT_EDGE', kit.HIGHLIGHT_EDGE],
  ])('%s is the slice 1 string', (name, source) => {
    expect((cs as unknown as Record<string, string>)[name]).toBe(source)
  })

  // ux3 to-place-3: the final mocks' .cf-phead, a separate token so Rules and Scenarios keep the sentence-case head.
  it('KIT_PHEAD is the mock .cf-phead: 11/15, 700, .05em, uppercase; KIT_PANEL_HEAD stays sentence case', () => {
    expect(cs.KIT_PHEAD).toBe(
      'text-muted-foreground text-[11px] leading-[15px] font-bold tracking-[.05em] uppercase'
    )
    expect(cs.KIT_PANEL_HEAD).not.toContain('uppercase')
  })

  // Money › Funders' section captions (mock money-funders-reorg tr.cap): KIT_PHEAD's head at 800, inside a grid.
  it('KIT_CAPTION is the mock tr.cap: 11/15, 800, .05em, uppercase', () => {
    expect(cs.KIT_CAPTION).toBe(
      'text-muted-foreground text-[11px] leading-[15px] font-extrabold tracking-[.05em] uppercase'
    )
  })

  // ux3 to-place-4: the opened row's meta is the mock's .cf-pmeta, 12.5/18 (KIT_PMETA stays 12px for the rest).
  it('KIT_POPEN_META is 12.5/18 muted', () => {
    expect(cs.KIT_POPEN_META).toBe('text-muted-foreground text-[12.5px] leading-[18px]')
    expect(cs.KIT_PMETA).toBe('text-muted-foreground text-xs')
  })

  it('KIT_PILL is the kit PILL record', () => {
    expect(cs.KIT_PILL).toBe(kit.PILL)
  })

  it('pins the strings slice 1 has none for to cs-type.css', () => {
    expect(cs.KIT_PMETA).toBe('text-muted-foreground text-xs')
    expect(cs.KIT_SMALL).toBe('text-muted-foreground text-xs')
    expect(cs.KIT_PANEL_HEAD).toBe('text-muted-foreground text-[11.5px] leading-[1.5] font-bold')
    expect(cs.KIT_LABEL).toBe('text-foreground text-[13.5px] leading-normal font-semibold')
    expect(cs.KIT_BODY).toBe('text-[13.5px] leading-normal')
    expect(cs.KIT_PANEL).toBe('text-sm')
    expect(cs.KIT_SUBHEAD).toBe('text-foreground text-[12.5px] leading-[18.75px] font-semibold')
    expect(cs.KIT_CARD_TITLE).toBe('font-bold')
    expect(cs.KIT_PANEL_RULE).toBe('border-dashed border-amber-300 dark:border-amber-800')
  })

  it('pairs every raw palette colour with its dark: partner', () => {
    expect(unpairedTokens(Object.entries(cs), PROVISIONAL_EXPORTS)).toEqual([])
  })
})

/**
 * The final design language (2026-10-09, owner-approved kit final-v2/kit.html + cs-final.css). The
 * strings above that slice 1 owned and the kit now overrides (KIT_BTN_TOOL, KIT_BTN/KIT_BTN2, KIT_SEG*,
 * KIT_FLABEL, KIT_LINK) are pinned here instead, by what the kit requires.
 */
describe('tokens.ts carries the final design language (design-language.md)', () => {
  const classes = (value: string) => value.split(/\s+/)

  it.each([
    'KIT_PICKER',
    'KIT_SEARCH',
    'KIT_BTN',
    'KIT_BTN2',
    'KIT_BTN_CSV',
    'KIT_DATE',
    'KIT_NUM',
    'KIT_NUM_FILLED',
    'KIT_TEXT',
    'KIT_SEG_WELL',
  ])('§2: %s is one 26px control', (name) => {
    expect(classes((cs as unknown as Record<string, string>)[name] ?? '')).toContain('h-[26px]')
  })

  it.each(['KIT_PICKER', 'KIT_SEARCH', 'KIT_BTN2', 'KIT_BTN_CSV', 'KIT_DATE'])(
    '§3: %s is card white at 12.5px',
    (name) => {
      const value = classes((cs as unknown as Record<string, string>)[name] ?? '')
      expect(value).toContain('bg-card')
      expect(value).toContain('text-[12.5px]')
      expect(value).not.toContain('bg-background')
    }
  )

  it.each(['KIT_PICKER_FIELD', 'KIT_FIELD', 'KIT_DATE_FIELD'])(
    '§2: %s is the 30px, 13.5px editor field on card white',
    (name) => {
      const value = classes((cs as unknown as Record<string, string>)[name] ?? '')
      expect(value).toContain('h-[30px]')
      expect(value).toContain('text-[13.5px]')
      expect(value).toContain('bg-card')
    }
  )

  // Owner, 2026-12-23: one field and one label, everywhere (#3799).
  it.each(['KIT_FIELD', 'KIT_FIELD_SEARCH', 'KIT_FIELD_AREA', 'KIT_FIELD_SELECT'])(
    'one field: %s has the one face, focus and disabled state',
    (name) => {
      const value = classes((cs as unknown as Record<string, string>)[name] ?? '')
      expect(value).toEqual(
        expect.arrayContaining([
          'bg-card',
          'border-border',
          'rounded-lg',
          'text-[13.5px]',
          'focus-visible:ring-2',
          'disabled:opacity-45',
          'disabled:cursor-not-allowed',
        ])
      )
    }
  )

  it('one field: typed text is never bold, even inside a bold label', () => {
    for (const face of [cs.KIT_FIELD, cs.KIT_FIELD_SEARCH, cs.KIT_FIELD_AREA])
      expect(classes(face)).toContain('font-normal')
  })

  it('one field: a text area grows in height, the others are 30px', () => {
    for (const face of [cs.KIT_FIELD, cs.KIT_FIELD_SEARCH, cs.KIT_FIELD_SELECT])
      expect(classes(face)).toContain('h-[30px]')
    expect(classes(cs.KIT_FIELD_AREA)).not.toContain('h-[30px]')
    expect(classes(cs.KIT_FIELD_AREA)).toEqual(expect.arrayContaining(['min-h-16', 'resize-y']))
  })

  it('one field: a search box keeps room for its glyph, which sits 10px in', () => {
    expect(classes(cs.KIT_FIELD_SEARCH)).toContain('pl-[34px]')
    expect(classes(cs.KIT_FIELD_SEARCH)).not.toContain('px-2')
    expect(classes(cs.KIT_FIELD_GLYPH)).toEqual(
      expect.arrayContaining(['absolute', 'top-1/2', 'left-2.5', 'h-4', 'w-4'])
    )
  })

  it('one label: 12.5px, semibold, in the text colour, no capitals and no tracking', () => {
    const label = classes(cs.KIT_FIELD_LABEL)
    expect(label).toEqual(
      expect.arrayContaining(['text-foreground', 'text-[12.5px]', 'font-semibold'])
    )
    expect(cs.KIT_FIELD_LABEL).not.toMatch(/uppercase|tracking|muted/)
  })

  it('keeps the retired names as aliases until the screens move off them', () => {
    expect(cs.KIT_BTN_TOOL).toBe(cs.KIT_BTN_CSV)
  })

  // Conformance gap 5 (owner 10-10): the last screens moved off the native-select and old-box names
  // (every select is Picker, every editor box KIT_FIELD, the Scenarios date KIT_DATE), so they are gone.
  it.each(['CS_SELECT', 'CS_SELECT_CTL', 'CS_INPUT'])(
    'no longer exports the retired %s',
    (name) => {
      expect(name in cs).toBe(false)
    }
  )

  it('§1: a filter label is 12.5px muted', () => {
    expect(classes(cs.KIT_FLABEL)).toEqual(
      expect.arrayContaining(['text-muted-foreground', 'text-[12.5px]'])
    )
  })

  it("an editor grid's label is the one field label, on one line (owner 2026-12-26)", () => {
    expect(classes(cs.KIT_FGRID_LABEL)).toEqual([
      ...classes(cs.KIT_FIELD_LABEL),
      'whitespace-nowrap',
    ])
  })

  it('§1: a card form label (the Sandbox cards) keeps its pre-kit 14px foreground look', () => {
    expect(classes(cs.KIT_CLABEL)).toEqual(['text-foreground', 'text-sm'])
  })

  it('§9: one green band (forest-200 at 24% over the card; forest-900 at 55% in the dark)', () => {
    expect(cs.KIT_BAND).toContain('var(--color-forest-200)_24%')
    expect(cs.KIT_BAND).toContain('dark:bg-[color-mix(in_oklab,var(--color-forest-900)_55%')
    expect(cs.KIT_BAND_WARN).toContain('var(--color-amber-100)_55%')
    expect(cs.KIT_BAND_EDGE).toContain('border-t')
    expect(cs.KIT_OK_BG).toContain('var(--color-forest-200)_55%')
    expect(cs.KIT_OK_INK).toContain('text-forest-800')
  })

  it('§9: no emerald or yellow band survives in the kit', () => {
    const everything = [
      ...(Object.values(cs) as unknown[]).filter((v): v is string => typeof v === 'string'),
      kit.TD,
      kit.TH,
      kit.TFOOT_CELL,
      kit.TFOOT_CELL_WRAP,
      kit.GROUP_ROW,
      ...Object.values(kit.PILL),
    ].join(' ')
    expect(everything).not.toMatch(/\b(bg|text)-(emerald|yellow)-\d/)
  })

  it('§9: a section row on another cell grid takes the same band and type, with its own side padding', () => {
    // Metrics' drill-down table pads its cells px-4 (PR 6b); the kit's own rows stay px-2.
    expect(kit.GROUP_ROW_BAND).toContain(cs.KIT_BAND)
    expect(kit.GROUP_ROW_BAND).toContain(cs.KIT_BAND_EDGE)
    expect(classes(kit.GROUP_ROW_BAND).filter((c) => /^p[xlr]-/.test(c))).toEqual([])
    expect(classes(kit.GROUP_ROW)).toEqual([...classes(kit.GROUP_ROW_BAND), 'px-2'])
  })

  it('§9–10: section rows and every total row sit in the band', () => {
    expect(kit.GROUP_ROW).toContain(cs.KIT_BAND)
    expect(kit.TFOOT_CELL).toContain(cs.KIT_BAND)
    expect(kit.TFOOT_CELL_WRAP).toContain(cs.KIT_BAND)
    expect(kit.TFOOT_CELL).toContain('font-bold')
  })

  it('§2, §8: cells are padded 5px 8px with a light rule on every column but the first', () => {
    expect(classes(kit.TD)).toEqual(
      expect.arrayContaining(['px-2', 'py-[5px]', 'first:border-l-0'])
    )
    expect(kit.TD).toContain(cs.KIT_RULE)
    expect(kit.TH).toContain(cs.KIT_RULE)
    expect(cs.KIT_RULE).toContain('var(--color-border)_75%')
    expect(cs.KIT_RULE_GROUP).toContain('border-l')
  })

  // Scan #3109: the primary button keeps the hover the household button it replaced had.
  it('§4: the primary button darkens on hover', () => {
    expect(classes(cs.KIT_BTN)).toEqual(
      expect.arrayContaining(['hover:bg-forest-800', 'dark:hover:bg-forest-600'])
    )
  })

  /** One set of buttons, taller in a dialog (owner 2026-12-23, #3803). */
  describe('§4: the one button set', () => {
    const token = (name: string) => classes((cs as unknown as Record<string, string>)[name] ?? '')
    const SET = ['KIT_BTN', 'KIT_BTN_SOFT', 'KIT_BTN2', 'KIT_BTN_DANGER', 'KIT_BTN_DANGER2']

    it.each(SET)('%s is 26px on a page and 32px in a dialog', (name) => {
      expect(token(name)).toEqual(
        expect.arrayContaining([
          'h-[26px]',
          'px-2.5',
          'text-[12.5px]',
          'in-data-kit-dialog:h-8',
          'in-data-kit-dialog:px-3.5',
          'in-data-kit-dialog:text-[13.5px]',
        ])
      )
    })

    it.each(SET)('%s centres its words when stretched, and may be stretched', (name) => {
      expect(token(name)).toContain('justify-center')
      // `flex-none` would beat a call site's `flex-1`.
      expect(token(name)).toContain('shrink-0')
      expect(token(name)).not.toContain('flex-none')
    })

    it.each(SET)('%s draws its icon at 14px whatever size the call site gave it', (name) => {
      expect(token(name)).toContain('[&_svg]:size-3.5')
    })

    it('soft is the pale green one, for one part of what the main button runs (#3805)', () => {
      expect(token('KIT_BTN_SOFT')).toEqual(
        expect.arrayContaining(['bg-secondary', 'text-secondary-foreground'])
      )
      expect(token('KIT_BTN_SOFT')).not.toContain('bg-card')
    })

    it('danger is a filled red button, and its quiet partner red words on the white one', () => {
      expect(token('KIT_BTN_DANGER')).toEqual(
        expect.arrayContaining(['bg-red-700', 'text-white', 'dark:bg-red-600'])
      )
      expect(token('KIT_BTN_DANGER2')).toEqual(
        expect.arrayContaining(['bg-card', 'text-red-700', 'dark:text-red-300'])
      )
    })

    it.each(['KIT_BTN2_BAR', 'KIT_BTN_CSV', 'KIT_BTN_CSV_ON_WHITE'])(
      '%s is a toolbar control, so it stays 26px beside the pickers of a dialog',
      (name) => {
        expect(token(name)).toContain('h-[26px]')
        expect(token(name).filter((c) => c.startsWith('in-data-kit-dialog:'))).toEqual([])
      }
    )

    it.each([
      'KIT_GLYPH_BTN',
      'KIT_GLYPH_BTN_ON',
      'KIT_GLYPH_BTN_DANGER',
      'KIT_GLYPH_BTN_ON_GREEN',
    ])('%s is a 26px square with a 16px icon and no box', (name) => {
      expect(token(name)).toEqual(
        expect.arrayContaining(['h-[26px]', 'w-[26px]', 'rounded-lg', '[&_svg]:size-4'])
      )
      expect(token(name)).not.toContain('border')
    })

    it('the icon button on green is white of its own, whatever ink its band sets', () => {
      expect(token('KIT_GLYPH_BTN_ON_GREEN')).toEqual(
        expect.arrayContaining(['text-white/80', 'hover:text-white'])
      )
    })

    it.each(['KIT_ROW_BTN', 'KIT_ROW_BTN_MAIN'])('%s is 20px with a 12px icon', (name) => {
      expect(token(name)).toEqual(expect.arrayContaining(['h-5', 'gap-1', '[&_svg]:size-3']))
    })

    it('a disabled row button keeps its face when pointed at', () => {
      expect(token('KIT_ROW_BTN')).toContain('disabled:hover:bg-card')
    })

    it('a quiet link is grey ink at the sizes of the green one', () => {
      expect(token('KIT_QUIET_LINK_SM')).toEqual(
        expect.arrayContaining(['text-muted-foreground', 'hover:underline', 'text-xs'])
      )
      expect(token('KIT_QUIET_LINK_CELL')).toEqual(
        expect.arrayContaining(['text-muted-foreground', 'hover:underline', 'text-sm'])
      )
    })
  })

  it('a link that takes something away is the red of the second danger button, underlined on hover', () => {
    expect(classes(cs.KIT_LINK_SM_DANGER)).toEqual(
      expect.arrayContaining(['text-red-700', 'dark:text-red-300', 'hover:underline', 'text-xs'])
    )
    expect(classes(cs.KIT_LINK_SM_DANGER)).not.toContain('text-primary')
  })

  it('has a cell-size link in amber, for a count that waits on staff', () => {
    expect(classes(cs.KIT_LINK_CELL_AMBER)).toEqual(
      classes('text-amber-700 dark:text-amber-300 font-medium hover:underline text-sm')
    )
  })

  it('a grey link that opens something in place has a dotted line under it at rest, and one line only', () => {
    const dotted = classes(cs.KIT_QUIET_LINK_SM_DOTTED)
    expect(dotted).toEqual(
      expect.arrayContaining(['text-muted-foreground', 'text-xs', 'border-b', 'border-dotted'])
    )
    expect(dotted).not.toContain('hover:underline')
  })

  it('§19: every link carries a size', () => {
    expect(classes(cs.KIT_LINK)).toContain('text-[13.5px]')
    expect(classes(cs.KIT_LINK_SM)).toContain('text-xs')
    expect(classes(cs.KIT_LINK_CELL)).toContain('text-sm')
  })

  it("§19: but the link inside a sentence, which takes the sentence's", () => {
    expect(classes(cs.KIT_LINK_INLINE).filter((c) => /^text-(\[|xs|sm|base)/.test(c))).toEqual([])
    expect(classes(cs.KIT_LINK_INLINE)).toContain('text-primary')
  })

  it('§12: the footnote mark is 0.72em and the notes 11.5px', () => {
    expect(classes(cs.KIT_SUP)).toEqual(
      expect.arrayContaining(['text-[0.72em]', 'leading-[0]', 'align-super'])
    )
    expect(classes(cs.KIT_NOTES)).toContain('text-[11.5px]')
  })

  // Preflight gives <sup> `position: relative; top: -0.5em`; with align-super that raised it twice
  // (4px above the mock's `.cf-sup`, measured on reports-zip.html). `static` drops the second lift.
  it('§12: the footnote mark is raised once, by align-super alone', () => {
    expect(classes(cs.KIT_SUP)).toContain('static')
  })

  it('§13: a cut cell truncates', () => {
    expect(classes(cs.KIT_CUT)).toEqual(expect.arrayContaining(['truncate', 'max-w-full']))
  })

  it('§23: a scroll box is a bounded card in the page flow, never holding the wheel', () => {
    expect(classes(cs.KIT_BOUNDED)).toEqual(
      expect.arrayContaining(['max-h-[420px]', 'overflow-auto'])
    )
    expect(cs.KIT_BOUNDED).not.toContain('overscroll-contain')
    expect(kit.SCROLL_BOX).not.toContain('overscroll-contain')
  })

  it('KIT_NOTE_SCROLL: a long note scrolls by itself, and nothing else about a short one changes', () => {
    expect(classes(cs.KIT_NOTE_SCROLL)).toEqual(
      classes('max-h-[100px] overflow-y-auto [overflow-wrap:anywhere]')
    )
  })

  it('§5: the toolbar is one row that never wraps', () => {
    expect(classes(cs.KIT_TOOLBAR)).toEqual(expect.arrayContaining(['flex', 'flex-nowrap']))
  })

  it('§5: a page header on the page itself is the same row, wrapping, with a wider gap (#3805)', () => {
    expect(classes((cs as unknown as Record<string, string>)['KIT_TOOLBAR_PAGE'] ?? '')).toEqual([
      ...['flex', 'min-h-[30px]', 'flex-wrap', 'items-center', 'gap-x-3.5', 'gap-y-2'],
      ...['text-[12.5px]', 'leading-[18px]'],
    ])
  })

  it('§18: the segmented well fills the picked choice with primary', () => {
    expect(classes(cs.KIT_SEG_ON)).toContain('bg-primary')
    expect(classes(cs.KIT_SEG_OFF)).not.toContain('bg-primary')
  })

  it('§24: the editor lays two columns, and its field grid label · field · label · field', () => {
    expect(classes(cs.KIT_FORM2)).toEqual(
      expect.arrayContaining(['grid', 'grid-cols-[minmax(0,3fr)_minmax(0,2fr)]'])
    )
    expect(classes(cs.KIT_FGRID)).toContain(
      'grid-cols-[max-content_minmax(0,1fr)_max-content_minmax(0,1fr)]'
    )
  })
})

describe('KIT_HERO_TITLE (audit K2)', () => {
  it('is DM Sans like every other title: at 16px it says so itself, no important modifier needed (#2954)', () => {
    expect(cs.KIT_HERO_TITLE.split(' ')).toContain('font-sans')
    expect(cs.KIT_HERO_TITLE).not.toContain('!')
  })
})

describe('the warn line (a block that needs staff, as one line)', () => {
  it('is the warn band with its amber border and ink, each with its dark partner', () => {
    expect(cs.KIT_WARN_LINE).toContain(kit.KIT_BAND_WARN)
    expect(cs.KIT_WARN_LINE).toMatch(/border-amber-300 .*dark:border-amber-800/)
    expect(cs.KIT_WARN_INK).toBe('text-amber-800 dark:text-amber-200')
  })
})
