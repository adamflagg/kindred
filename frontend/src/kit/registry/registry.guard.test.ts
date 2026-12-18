import { render } from '@testing-library/react'
import { createElement } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { KIT_FAMILIES } from './families'
import { CAPTURED_FAMILIES, KIT_REGISTRY, KIT_REGISTRY_FILES, provisionalExports } from './index'
import type { KitEntry } from './types'

const KIT_MODULES = import.meta.glob<Record<string, unknown>>(
  [
    '../**/*.{ts,tsx}',
    '!../**/*.test.{ts,tsx}',
    '!../registry/**',
    '!../capture/**',
    '!../gallery/**',
    '!../kitRatchet.ts',
  ],
  { eager: true }
)

function isComponent(name: string, value: unknown): boolean {
  if (!/^[A-Z]/.test(name) || !/[a-z]/.test(name)) return false
  if (typeof value === 'function') return true
  return typeof value === 'object' && value !== null && '$$typeof' in value
}

const ALL_EXPORTS = new Set<string>()
const COMPONENT_EXPORTS = new Set<string>()
for (const mod of Object.values(KIT_MODULES)) {
  for (const [name, value] of Object.entries(mod)) {
    ALL_EXPORTS.add(name)
    if (isComponent(name, value)) COMPONENT_EXPORTS.add(name)
  }
}

const RAW_SOURCES = import.meta.glob<string>(['./*.tsx', '!./*.test.tsx'], {
  eager: true,
  query: '?raw',
  import: 'default',
})

describe('kit registry guard', () => {
  it("finds the kit's components (the export scan is not empty)", () => {
    for (const n of ['DataTable', 'Picker', 'Modal', 'Tooltip'])
      expect(COMPONENT_EXPORTS.has(n)).toBe(true)
    expect(COMPONENT_EXPORTS.size).toBeGreaterThanOrEqual(46)
  })

  it('has an entry for every kit component export', () => {
    const covered = new Set(KIT_REGISTRY.map((e) => e.export))
    expect([...COMPONENT_EXPORTS].filter((n) => !covered.has(n)).sort()).toEqual([])
  })

  it('names a real kit export in every entry', () => {
    expect(KIT_REGISTRY.filter((e) => !ALL_EXPORTS.has(e.export)).map((e) => e.id)).toEqual([])
  })

  it('gives every entry a unique id', () => {
    const ids = KIT_REGISTRY.map((e) => e.id)
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([])
  })

  it('names a known family in every entry, and starts its id with it', () => {
    for (const e of KIT_REGISTRY) {
      expect(KIT_FAMILIES.includes(e.family)).toBe(true)
      expect(e.id).toMatch(new RegExp(`^${e.family}\\.[a-z0-9]+(?:-[a-z0-9]+)*$`))
    }
  })

  it('points every nearest id at another entry', () => {
    const ids = new Set(KIT_REGISTRY.map((e) => e.id))
    for (const e of KIT_REGISTRY) {
      for (const n of e.nearest) {
        expect(ids.has(n), `${e.id} -> ${n}`).toBe(true)
        expect(n).not.toBe(e.id)
      }
    }
  })

  it('records where a provisional entry was captured from', () => {
    for (const e of KIT_REGISTRY.filter((x) => x.status === 'provisional')) {
      expect(e.origin.length, e.id).toBeGreaterThanOrEqual(1)
      for (const p of e.origin) {
        expect(p.startsWith('frontend/src/'), p).toBe(true)
        expect(p.includes('.test.'), p).toBe(false)
      }
    }
  })

  it('wires every registry file into KIT_REGISTRY_FILES', () => {
    const files = Object.keys(import.meta.glob(['./*.tsx', '!./*.test.tsx']))
      .map((p) => p.replace(/^\.\/(.+)\.tsx$/, 'kit/registry/$1.tsx'))
      .sort()
    expect(Object.keys(KIT_REGISTRY_FILES).sort()).toEqual(files)
    expect(KIT_REGISTRY.length).toBe(
      Object.values(KIT_REGISTRY_FILES).reduce((n, f) => n + f.entries.length, 0)
    )
  })

  it('holds a pre-created file for every plan slug', () => {
    expect(Object.keys(KIT_REGISTRY_FILES)).toEqual(
      [
        'seed',
        'tabs',
        'tiles',
        'chips',
        'tables',
        'pickers',
        'toolbars',
        'states',
        'overlays',
        'forms',
        'chrome',
        'charts',
        'covered-sweep',
        'other',
        'aid-unfold',
      ].map((s) => `kit/registry/${s}.tsx`)
    )
  })

  it("passes no class strings in a specimen (the registry is outside Tailwind's sources)", () => {
    expect(Object.keys(RAW_SOURCES).length).toBeGreaterThan(0)
    for (const [file, src] of Object.entries(RAW_SOURCES)) {
      expect(src, file).not.toMatch(/\bclassName\s*=/)
      expect(src, file).not.toMatch(/\bclass\s*=/)
    }
  })

  it('lists each captured family once, and only known families', () => {
    expect(new Set(CAPTURED_FAMILIES).size).toBe(CAPTURED_FAMILIES.length)
    for (const f of CAPTURED_FAMILIES) expect(KIT_FAMILIES.includes(f)).toBe(true)
  })

  it('page-tabs and switch are captured', () => {
    expect(CAPTURED_FAMILIES).toContain('page-tabs')
    expect(CAPTURED_FAMILIES).toContain('switch')
  })

  it.each(KIT_REGISTRY.map((e) => [e.id, e] as const))('renders the %s specimen', (_id, entry) => {
    const { container } = render(createElement(MemoryRouter, null, entry.specimen()))
    expect(container.innerHTML).not.toBe('')
  })

  describe('provisionalExports', () => {
    it('lists the export of every provisional entry and no final one', () => {
      const mk = (id: string, exp: string, status: KitEntry['status']): KitEntry => ({
        id,
        family: 'tile',
        export: exp,
        status,
        origin: [],
        nearest: [],
        note: '',
        specimen: () => null,
      })
      const got = provisionalExports([
        mk('tile.a', 'Tile', 'final'),
        mk('tile.b', 'Tile', 'provisional'),
        mk('chip.a', 'Chip', 'final'),
        mk('tile.geo', 'KIT_TILE_GEO', 'provisional'),
      ])
      expect(got).toEqual(new Set(['Tile', 'KIT_TILE_GEO']))
    })
  })
})
