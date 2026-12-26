import { describe, expect, it } from 'vitest'
import { CHIP_SHAPES, CHIP_TONES } from '../chipLooks'
import { SHAPE_ROWS, entries } from './chips'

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

/** The keys of `keys` that `source` names as a quoted literal. */
function named(source: string, keys: readonly string[]): string[] {
  return keys.filter((k) => source.includes(`'${k}'`) || source.includes(`"${k}"`))
}

/** The provisional looks: the dots and the Audit Log's value highlight. */
const LEFT = /^(dot|value)(-|$)/
const SHAPES = Object.keys(CHIP_SHAPES).filter((k) => LEFT.test(k))
const TONES = Object.keys(CHIP_TONES).filter((k) => LEFT.test(k))

/** The provisional shapes `source` draws. By attribute: 'dot' and 'value' are common words. */
const drawn = (source: string) => SHAPES.filter((k) => source.includes(`shape="${k}"`))

describe('chip registry', () => {
  it('registers every chip shape', () => {
    const variants = new Set(entries.map((e) => e.variant))
    for (const shape of Object.keys(CHIP_SHAPES)) expect(variants.has(shape), shape).toBe(true)
  })

  it('settles the pill, its sizes, the mark and the count, and leaves five looks on the list', () => {
    // Owner, 2026-12-23 (#3802): one pill plus a tiny square; `row` is the roomier pill he asked for on 2026-12-26. What stays is kept for now, not marked final.
    const ids = (status: string) =>
      entries
        .filter((e) => e.status === status)
        .map((e) => e.id)
        .sort()
    for (const e of entries) expect(e.family).toBe('chip')
    expect(ids('provisional')).toEqual([
      'chip.dot',
      'chip.dot-pulse',
      'chip.dot-pulse-lg',
      'chip.freshness',
      'chip.value',
    ])
    expect(ids('final')).toEqual([
      'chip.button',
      'chip.count',
      'chip.link',
      'chip.list',
      'chip.mark',
      'chip.pill',
      'chip.role',
      'chip.row',
      'chip.soft',
      'chip.tip',
    ])
  })

  it('gives every entry a distinct id', () => {
    const ids = entries.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('finds call sites (the source scan is not empty)', () => {
    expect(FILES.filter(([, s]) => drawn(s).length > 0).length).toBe(5)
  })

  // The settled shapes are the kit's own words for a chip and need no list of who uses them; a provisional
  // shape does, so the next pass can find every place it draws.
  it('lists every file that draws a provisional shape, with the tones it draws', () => {
    const missing: string[] = []
    for (const [file, source] of FILES) {
      for (const shape of drawn(source))
        if (!SHAPE_ROWS.some((r) => r.shape === shape && r.origin.includes(file)))
          missing.push(`${shape} <- ${file}`)
      for (const tone of named(source, TONES))
        if (!SHAPE_ROWS.some((r) => r.tones.includes(tone as never) && r.origin.includes(file)))
          missing.push(`${tone} <- ${file}`)
    }
    expect(missing).toEqual([])
  })

  it('names only origins that still draw the row’s shape', () => {
    const sources = new Map(FILES)
    const stale = SHAPE_ROWS.flatMap((r) =>
      r.origin.filter((file) => !drawn(sources.get(file) ?? '').includes(r.shape))
    )
    expect(stale).toEqual([])
  })
})
