import ts from 'typescript'
import { describe, expect, it } from 'vitest'

import { BUTTON_LOOK } from '../buttonLooks'
import type { CsvLook } from '../CsvButton'
import type { DateLook } from '../dateFormats'
import type { DefRefLook } from '../DefinitionNotes'
import { TEXT_LOOK } from '../textLooks'
import { captured, entries } from './covered-sweep'
import { KIT_REGISTRY } from './index'

/** Every captured look of each prop (the type is the source; a missing key is a type error here). */
const CSV_LOOKS: Record<Exclude<CsvLook, 'kit'>, true> = {
  ghostIcon: true,
}
const DATE_LOOKS: Record<DateLook, true> = {
  usMonthDayYearTime: true,
  usMonthDayTime: true,
  usWeekdayMonthDay: true,
  usWeekdayYearMonthDay: true,
  usClockSeconds: true,
  usWeekdayLongMonthDay: true,
  usMonthDayYear: true,
  usLongMonthDayYear: true,
  fnsAgo: true,
}
/** The whole formatters 12c moved into kit/dateFormats.ts: each is one entry with no variant. */
const MOVED_DATE_FORMATTERS = ['formatDayRange', 'formatPrintStamp'] as const
const DEF_REF_LOOKS: Record<Exclude<DefRefLook, 'kit'>, true> = {
  em80: true,
  chartTitle: true,
  onForestBand: true,
}

/**
 * App source outside the captured pieces themselves: every file that could pick a captured look. Tests,
 * the look data, the pieces that draw them (CsvButton, DefRef) and the registry/capture/gallery folders
 * are not call sites.
 */
const SOURCES = import.meta.glob<string>(
  [
    '../../**/*.{ts,tsx}',
    '!../../**/*.test.{ts,tsx}',
    '!../../test/**',
    '!../buttonLooks.ts',
    '!../CsvButton.tsx',
    '!../DefinitionNotes.tsx',
    '!../textLooks.ts',
    '!../dateFormats.ts',
    '!../registry/**',
    '!../capture/**',
    '!../gallery/**',
  ],
  { query: '?raw', import: 'default', eager: true }
)

/** A glob key (relative to this folder) as a repo path, 'frontend/src/...'. */
function repoPath(key: string): string {
  const parts = ['frontend', 'src', 'kit', 'registry']
  for (const part of key.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.') parts.push(part)
  }
  return parts.join('/')
}

/**
 * Each captured look a file picks, as `export:variant`: `BUTTON_LOOK.key`, `TEXT_LOOK.key`,
 * `<CsvButton look="…">`, `<DefRef look="…">`, `formatDateLook(at, '…')`, and a call of a moved date
 * formatter as `name:undefined` (it has no variant).
 */
function picks(path: string, source: string): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const out: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node)) {
      const map = node.expression.getText(file)
      if (map === 'BUTTON_LOOK' || map === 'TEXT_LOOK')
        out.push(`${map}:${node.name.getText(file)}`)
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text
      const look = node.arguments[1]
      if (name === 'formatDateLook' && look !== undefined && ts.isStringLiteral(look))
        out.push(`${name}:${look.text}`)
      if ((MOVED_DATE_FORMATTERS as readonly string[]).includes(name)) out.push(`${name}:undefined`)
    }
    // A moved formatter passed on by reference (`stamp={formatPrintStamp}`).
    if (
      ts.isIdentifier(node) &&
      ts.isJsxExpression(node.parent) &&
      (MOVED_DATE_FORMATTERS as readonly string[]).includes(node.text)
    )
      out.push(`${node.text}:undefined`)
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(file)
      if (tag === 'CsvButton' || tag === 'DefRef')
        for (const a of node.attributes.properties)
          if (
            ts.isJsxAttribute(a) &&
            a.name.getText(file) === 'look' &&
            a.initializer !== undefined &&
            ts.isStringLiteral(a.initializer)
          )
            out.push(`${tag}:${a.initializer.text}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return out
}

const PICKS: ReadonlyArray<readonly [string, string[]]> = Object.entries(SOURCES).map(
  ([key, source]) => [repoPath(key), picks(key, source)] as const
)

const variantsOf = (exportName: string) =>
  new Set(entries.filter((e) => e.export === exportName).map((e) => e.variant))

describe('covered-sweep registry (kit capture 12a, 12b, 12c)', () => {
  it('registers every BUTTON_LOOK key', () => {
    expect(variantsOf('BUTTON_LOOK')).toEqual(new Set(Object.keys(BUTTON_LOOK)))
  })

  it('registers every TEXT_LOOK key, the wrap and clamp under cut', () => {
    expect(variantsOf('TEXT_LOOK')).toEqual(new Set(Object.keys(TEXT_LOOK)))
    for (const e of entries.filter((x) => x.export === 'TEXT_LOOK'))
      expect(e.family, e.id).toBe(
        e.variant === 'valueWrap' || e.variant === 'valueClamp' ? 'cut' : 'type'
      )
    const ids = entries.filter((x) => x.export === 'TEXT_LOOK').map((x) => x.id)
    expect(ids).toContain('cut.value-wrap')
    expect(ids).toContain('cut.value-clamp')
    expect(ids).toContain('type.drawer-section-head')
  })

  it('registers the three money formatters', () => {
    const money = entries.filter((e) =>
      ['formatDollarsLocale', 'formatSignedDollarsLocale', 'formatRoundDollars'].includes(e.export)
    )
    expect(money.map((e) => [e.id, e.export])).toEqual([
      ['type.dollars-locale', 'formatDollarsLocale'],
      ['type.signed-dollars-locale', 'formatSignedDollarsLocale'],
      ['type.round-dollars', 'formatRoundDollars'],
    ])
    for (const e of money) {
      expect(e.family, e.id).toBe('type')
      expect(e.status, e.id).toBe('provisional')
      expect(e.variant, e.id).toBeUndefined()
      expect(e.nearest, e.id).toEqual(['type.whole-money'])
    }
  })

  it('registers every DateLook key and the two moved formatters', () => {
    expect(variantsOf('formatDateLook')).toEqual(new Set(Object.keys(DATE_LOOKS)))
    for (const e of entries.filter((x) => x.export === 'formatDateLook')) {
      expect(e.family, e.id).toBe('date')
      expect(e.status, e.id).toBe('provisional')
    }
    const moved = entries.filter((e) =>
      (MOVED_DATE_FORMATTERS as readonly string[]).includes(e.export)
    )
    expect(moved.map((e) => [e.id, e.export])).toEqual([
      ['date.day-range', 'formatDayRange'],
      ['date.print-stamp', 'formatPrintStamp'],
    ])
    for (const e of moved) {
      expect(e.family, e.id).toBe('date')
      expect(e.status, e.id).toBe('provisional')
      expect(e.variant, e.id).toBeUndefined()
    }
    expect(entries.find((e) => e.id === 'date.print-stamp')?.nearest).toEqual([
      'date.us-weekday-year-month-day',
    ])
  })

  it('registers every captured CsvButton look', () => {
    expect(variantsOf('CsvButton')).toEqual(new Set(Object.keys(CSV_LOOKS)))
  })

  it('registers every captured DefRef look', () => {
    expect(variantsOf('DefRef')).toEqual(new Set(Object.keys(DEF_REF_LOOKS)))
  })

  // Settled in C2.
  const SETTLED = ['csv.ghost-icon']

  it('marks every captured entry provisional until C2 settles it', () => {
    for (const e of entries.filter((x) => x.variant !== undefined))
      expect(e.status, e.id).toBe(SETTLED.includes(e.id) ? 'final' : 'provisional')
  })

  it('adds the final entries for the kit tokens and helpers it names as nearest', () => {
    const finals = entries.filter((e) => e.status === 'final' && !SETTLED.includes(e.id))
    expect(finals.map((e) => [e.id, e.export])).toEqual([
      ['button.kit-btn', 'KIT_BTN'],
      ['button.kit-btn-soft', 'KIT_BTN_SOFT'],
      ['button.kit-btn2', 'KIT_BTN2'],
      ['button.kit-btn-sm', 'KIT_BTN_SM'],
      ['button.kit-row-btn', 'KIT_ROW_BTN'],
      ['button.kit-btn-danger', 'KIT_BTN_DANGER'],
      ['button.kit-btn-danger2', 'KIT_BTN_DANGER2'],
      ['button.kit-row-btn-main', 'KIT_ROW_BTN_MAIN'],
      ['button.kit-glyph-btn', 'KIT_GLYPH_BTN'],
      ['button.kit-glyph-btn-on', 'KIT_GLYPH_BTN_ON'],
      ['button.kit-glyph-btn-danger', 'KIT_GLYPH_BTN_DANGER'],
      ['button.kit-glyph-btn-on-green', 'KIT_GLYPH_BTN_ON_GREEN'],
      ['button.kit-open-row', 'KIT_OPEN_ROW'],
      ['button.kit-pick-row', 'KIT_PICK_ROW'],
      ['button.kit-pick-row-on', 'KIT_PICK_ROW_ON'],
      ['button.kit-link-sm', 'KIT_LINK_SM'],
      ['button.kit-quiet-link-sm', 'KIT_QUIET_LINK_SM'],
      ['type.kit-ok-ink', 'KIT_OK_INK'],
      ['type.kit-amber-note', 'KIT_AMBER_NOTE'],
      ['type.kit-phead', 'KIT_PHEAD'],
      ['type.kit-small', 'KIT_SMALL'],
      ['type.whole-money', 'formatWholeMoney'],
      ['date.short-date', 'formatShortDate'],
      ['date.long-date', 'formatLongDate'],
      ['date.camp-date-time', 'formatCampDateTime'],
      ['date.camp-time', 'formatCampTime'],
    ])
    for (const e of finals) {
      expect(e.origin, e.id).toEqual([])
      expect(e.variant, e.id).toBeUndefined()
    }
  })

  it('has every nearest id in KIT_REGISTRY', () => {
    const ids = new Set(KIT_REGISTRY.map((e) => e.id))
    for (const e of entries) {
      // A relative "3 days ago" has no designed kit format yet (section 3: fnsAgo's nearest is []).
      if (e.id !== 'date.fns-ago') expect(e.nearest.length, e.id).toBeGreaterThan(0)
      for (const n of e.nearest) expect(ids.has(n), `${e.id} -> ${n}`).toBe(true)
    }
  })

  it('declares csv and note captured', () => {
    expect(captured).toContain('csv')
    expect(captured).toContain('note')
  })

  it('declares cut and type captured', () => {
    expect(captured).toContain('cut')
    expect(captured).toContain('type')
  })

  it('declares button captured (12d)', () => {
    expect(captured).toContain('button')
  })

  it('declares date captured', () => {
    expect(captured).toContain('date')
  })

  it('finds call sites (the source scan is not empty)', () => {
    expect(PICKS.filter(([, p]) => p.length > 0).length).toBeGreaterThan(40)
  })

  // Provisional looks are today's faces, held for C2; new code uses the final kit parts
  // (design-language.md §4, §12). A file that picks a captured look must be one it was captured from.
  it("picks a captured look only in a file listed in that look's origin", () => {
    const origin = new Map(entries.map((e) => [`${e.export}:${e.variant}`, e.origin]))
    const stray: string[] = []
    for (const [file, ps] of PICKS)
      for (const p of new Set(ps))
        if (!(origin.get(p) ?? []).includes(file)) stray.push(`${p} <- ${file}`)
    expect(stray).toEqual([])
  })
})
