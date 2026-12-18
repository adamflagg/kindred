import ts from 'typescript'
import { describe, expect, it } from 'vitest'

import { BUTTON_LOOK } from '../buttonLooks'
import type { CsvLook } from '../CsvButton'
import type { DefRefLook } from '../DefinitionNotes'
import { captured, entries } from './covered-sweep'
import { KIT_REGISTRY } from './index'

/** Every captured look of each prop (the type is the source; a missing key is a type error here). */
const CSV_LOOKS: Record<Exclude<CsvLook, 'kit'>, true> = {
  ghostLabel: true,
  ghostIcon: true,
  mutedPill: true,
  primaryNote: true,
  hhDownload: true,
}
const DEF_REF_LOOKS: Record<Exclude<DefRefLook, 'kit'>, true> = {
  em80: true,
  chartTitle: true,
  onPrimary: true,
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

/** Each captured look a file picks, as `export:variant`: `BUTTON_LOOK.key`, `<CsvButton look="…">`, `<DefRef look="…">`. */
function picks(path: string, source: string): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const out: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node) && node.expression.getText(file) === 'BUTTON_LOOK')
      out.push(`BUTTON_LOOK:${node.name.getText(file)}`)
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

describe('covered-sweep registry (kit capture 12a)', () => {
  it('registers every BUTTON_LOOK key', () => {
    expect(variantsOf('BUTTON_LOOK')).toEqual(new Set(Object.keys(BUTTON_LOOK)))
  })

  it('registers every captured CsvButton look', () => {
    expect(variantsOf('CsvButton')).toEqual(new Set(Object.keys(CSV_LOOKS)))
  })

  it('registers every captured DefRef look', () => {
    expect(variantsOf('DefRef')).toEqual(new Set(Object.keys(DEF_REF_LOOKS)))
  })

  it('marks every captured entry provisional', () => {
    for (const e of entries.filter((x) => x.variant !== undefined))
      expect(e.status, e.id).toBe('provisional')
  })

  it('adds the final entries for the kit button tokens it names as nearest', () => {
    const finals = entries.filter((e) => e.status === 'final')
    expect(finals.map((e) => [e.id, e.export])).toEqual([
      ['button.kit-btn', 'KIT_BTN'],
      ['button.kit-btn2', 'KIT_BTN2'],
      ['button.kit-btn-sm', 'KIT_BTN_SM'],
      ['button.kit-row-btn', 'KIT_ROW_BTN'],
    ])
    for (const e of finals) {
      expect(e.origin, e.id).toEqual([])
      expect(e.variant, e.id).toBeUndefined()
    }
  })

  it('has every nearest id in KIT_REGISTRY', () => {
    const ids = new Set(KIT_REGISTRY.map((e) => e.id))
    for (const e of entries) {
      expect(e.nearest.length, e.id).toBeGreaterThan(0)
      for (const n of e.nearest) expect(ids.has(n), `${e.id} -> ${n}`).toBe(true)
    }
  })

  it('declares csv and note captured', () => {
    expect(captured).toContain('csv')
    expect(captured).toContain('note')
    expect(captured).not.toContain('button')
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
