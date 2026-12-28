/**
 * The grey of a table's column headings (owner, 2026-12-27, question 241). On a head's full `bg-muted` fill the app's
 * muted grey is 4.3 to 1 in light mode; 4.5 is the usual line for small words. Headings have their own grey, a little
 * darker, in every table. Dark mode reads well as it was, so there it is the muted grey. The amber headings (a column of
 * figures not final yet) sat at the same 4.3 and follow the same rule (question 255).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { FIXTURE_ROOT } from './capture/fixture'
import { HH_TH, HH_TH_NUM, TH, TH_AMBER } from './kitStyles'
import { AMBER_INK, TH_GROUP, TH_LABEL, TH_NUMBER, TH_SHAPE } from './reportStyles'
import { TABLE_LOOK } from './tableLooks'
import { KIT_TH_GREY } from './tokens'

const css = readFileSync(resolve(__dirname, '../index.css'), 'utf-8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
)
const block = (selector: string) =>
  new RegExp(`\\n {2}${selector.replace('.', '\\.')} \\{([^}]*)\\}`).exec(css)?.[1] ?? ''
type Hsl = readonly [number, number, number]
const read = (theme: string, name: string): Hsl => {
  const m = new RegExp(`--${name}:\\s*(?:hsl\\()?([\\d.]+) ([\\d.]+)% ([\\d.]+)%`).exec(theme)
  if (!m) throw new Error(`--${name} is not set`)
  return [Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100]
}
/** WCAG relative luminance of an hsl() colour. */
const luminance = ([h, s, l]: Hsl) => {
  const channel = (n: number) => {
    const k = (n + h / 30) % 12
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4)
}
const contrast = (a: Hsl, b: Hsl) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** Every element inside a captured column head that has words of its own, with its file. */
const headWords = (): Array<[string, Element]> =>
  readdirSync(FIXTURE_ROOT, { recursive: true, encoding: 'utf-8' })
    .filter((file) => file.endsWith('.html'))
    .flatMap((file) => {
      const box = document.createElement('div')
      box.innerHTML = readFileSync(join(FIXTURE_ROOT, file), 'utf-8')
      return [
        ...box.querySelectorAll('thead, thead *, [role="columnheader"], [role="columnheader"] *'),
      ]
        .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()))
        .map((el): [string, Element] => [file, el])
    })

describe('the grey of a table heading', () => {
  const light = block(':root')
  const dark = block('.dark')

  it('is easy to read in light mode on every fill a head has', () => {
    for (const fill of ['muted', 'card', 'background']) {
      expect(contrast(read(light, 'table-head'), read(light, fill)), fill).toBeGreaterThanOrEqual(
        4.5
      )
    }
  })

  it('is still a grey: lighter than the words of the table', () => {
    const paper = read(light, 'muted')
    expect(contrast(read(light, 'table-head'), paper)).toBeLessThan(
      contrast(read(light, 'foreground'), paper) / 2
    )
  })

  it('is the muted grey in dark mode, as it was', () => {
    expect(read(dark, 'table-head')).toEqual(read(dark, 'muted-foreground'))
  })

  it('has its utility: the colour is declared inside @theme', () => {
    expect(/@theme[^{]*\{([\s\S]*?)\n\}/.exec(css)?.[1]).toContain('--color-table-head:')
    expect(KIT_TH_GREY).toBe('text-table-head')
  })
})

describe('the amber of a table heading', () => {
  const light = block(':root')

  it('reads as well as the grey beside it in light mode', () => {
    const paper = read(light, 'muted')
    const amber = contrast(read(light, 'table-head-amber'), paper)
    expect(amber).toBeGreaterThanOrEqual(5)
    expect(amber).toBeLessThan(contrast(read(light, 'table-head'), paper) + 0.25)
  })

  it('is the amber of its figures in dark mode, as it was', () => {
    expect(block('.dark')).toMatch(/--table-head-amber:\s*var\(--color-amber-300\);/)
    expect(AMBER_INK.split(' ')).toContain('dark:text-amber-300')
  })

  it('has its utility: the colour is declared inside @theme', () => {
    expect(/@theme[^{]*\{([\s\S]*?)\n\}/.exec(css)?.[1]).toContain('--color-table-head-amber:')
    expect(TH_AMBER).toBe('text-table-head-amber')
  })

  it('is the only amber any captured column heading is written in', () => {
    const own: string[] = []
    const other: string[] = []
    for (const [file, el] of headWords()) {
      const inks = [...el.classList].filter((c) => /^text-(?:amber-|table-head-amber$)/.test(c))
      if (inks.length === 0) continue
      ;(inks.includes(TH_AMBER) ? own : other).push(`${file}: ${el.textContent}`)
    }
    expect(own.length).toBeGreaterThanOrEqual(3)
    expect(other).toEqual([])
  })
})

describe('every grey table heading wears it', () => {
  const HEAD_SLOT = /^(?:th|head|pinHead)/
  const slots: Array<[string, string]> = [
    ['TH', TH],
    ['HH_TH', HH_TH],
    ['HH_TH_NUM', HH_TH_NUM],
    ['TH_SHAPE', TH_SHAPE],
    ['TH_LABEL', TH_LABEL],
    ['TH_NUMBER', TH_NUMBER],
    ['TH_GROUP', TH_GROUP],
    ...Object.entries(TABLE_LOOK).flatMap(([name, look]) =>
      Object.entries(look as Record<string, string>)
        .filter(([slot]) => HEAD_SLOT.test(slot))
        .map(([slot, value]): [string, string] => [`${name}.${slot}`, value])
    ),
  ]

  it('none is the muted grey', () => {
    const weak = slots.filter(([, value]) => value.split(/\s+/).includes('text-muted-foreground'))
    expect(weak.map(([name]) => name)).toEqual([])
  })

  it('no two heading inks sit on one cell', () => {
    for (const [name, value] of slots) {
      const inks = value.split(/\s+/).filter((c) => /^text-(?:table-head|foreground)$/.test(c))
      expect(inks.length, name).toBeLessThanOrEqual(1)
    }
  })

  /**
   * The captured pages are the app's own markup, so a second line, a sort button or an ink set on the whole head row is
   * seen here too. Every family is read, since a card's capture holds its table.
   */
  it('nor is any word inside a column head: a second line, a sort button, a footnote mark', () => {
    const weak: string[] = []
    let heads = 0
    for (const file of readdirSync(FIXTURE_ROOT, { recursive: true, encoding: 'utf-8' })) {
      if (!file.endsWith('.html')) continue
      const box = document.createElement('div')
      box.innerHTML = readFileSync(join(FIXTURE_ROOT, file), 'utf-8')
      heads += box.querySelectorAll('thead th, [role="columnheader"]').length
      for (const el of box.querySelectorAll(
        'thead, thead *, [role="columnheader"], [role="columnheader"] *'
      )) {
        const inks = [...el.classList]
        // The footnote mark turns to the heading's grey by itself, but only inside a real <thead>.
        const turns =
          inks.includes('in-[thead]:text-table-head') && el.parentElement?.closest('thead') != null
        if (inks.includes('text-muted-foreground') && !turns)
          weak.push(`${file}: ${el.textContent}`)
      }
    }
    expect(heads).toBeGreaterThan(300)
    expect(weak).toEqual([])
  })
})
