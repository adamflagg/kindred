import { describe, expect, it } from 'vitest'
import { CHIP_SHAPES, CHIP_TONES } from '../chipLooks'
import { SHAPE_ROWS, chipId, entries } from './chips'

/**
 * App source outside the kit's own chip files: the call sites (and module maps) that select a chip
 * shape or tone by its key. Tests, the look data, the chip pieces and the registry/capture/gallery
 * folders are not call sites.
 */
const SOURCES = import.meta.glob<string>(
  [
    '../../**/*.{ts,tsx}',
    '!../../**/*.test.{ts,tsx}',
    '!../../test/**',
    '!../chipLooks.ts',
    '!../Chip.tsx',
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

const FILES: ReadonlyArray<readonly [string, string]> = Object.entries(SOURCES).map(
  ([key, source]) => [repoPath(key), source] as const
)

/** The module name a file is imported by: its path without the extension. */
const moduleName = (file: string) =>
  file
    .replace(/\.tsx?$/, '')
    .split('/')
    .pop() ?? ''

/** The keys of `keys` that `source` names as a quoted literal. */
function named(source: string, keys: readonly string[]): string[] {
  return keys.filter((k) => source.includes(`'${k}'`) || source.includes(`"${k}"`))
}

const SHAPE_KEYS = Object.keys(CHIP_SHAPES)
const TONE_KEYS = Object.keys(CHIP_TONES)

describe('chip registry', () => {
  it('registers every chip shape', () => {
    const variants = new Set(entries.map((e) => e.variant))
    for (const shape of Object.keys(CHIP_SHAPES)) expect(variants.has(shape), shape).toBe(true)
  })

  it('marks every chip entry provisional in family chip', () => {
    for (const e of entries) {
      expect(e.family).toBe('chip')
      expect(e.status).toBe('provisional')
    }
  })

  it('maps a shape key to a guard-valid id', () => {
    expect(chipId('full-1.5x0.5-10-b')).toBe('chip.full-1p5x0p5-10-b')
    expect(chipId('full-2x0.5-xs-m', 'button')).toBe('chip.button-full-2x0p5-xs-m')
  })

  it('gives every entry a distinct id', () => {
    const ids = entries.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('finds call sites (the source scan is not empty)', () => {
    expect(FILES.filter(([, s]) => named(s, SHAPE_KEYS).length > 0).length).toBeGreaterThan(20)
  })

  it("lists every file that names a shape in that shape's origin", () => {
    const missing: string[] = []
    for (const [file, source] of FILES)
      for (const shape of named(source, SHAPE_KEYS))
        if (!SHAPE_ROWS.some((r) => r.shape === shape && r.origin.includes(file)))
          missing.push(`${shape} <- ${file}`)
    expect(missing).toEqual([])
  })

  it('lists every tone a file names under a shape row of that file or of a call site importing it', () => {
    const callSites = FILES.filter(([, s]) => named(s, SHAPE_KEYS).length > 0)
    const missing: string[] = []
    for (const [file, source] of FILES) {
      const tones = named(source, TONE_KEYS)
      if (tones.length === 0) continue
      const name = moduleName(file)
      const users = new Set([
        file,
        ...callSites.filter(([, s]) => new RegExp(`from '[^']*/${name}'`).test(s)).map(([f]) => f),
      ])
      for (const tone of tones)
        if (
          !SHAPE_ROWS.some(
            (r) => r.tones.includes(tone as never) && r.origin.some((o) => users.has(o))
          )
        )
          missing.push(`${tone} <- ${file}`)
    }
    expect(missing).toEqual([])
  })

  it('names only origins that still select the row’s shape or one of its tones', () => {
    const sources = new Map(FILES)
    const stale: string[] = []
    for (const r of SHAPE_ROWS)
      for (const file of r.origin) {
        const source = sources.get(file) ?? ''
        if (named(source, [r.shape, ...r.tones]).length === 0) stale.push(`${r.shape} <- ${file}`)
      }
    expect(stale).toEqual([])
  })
})
