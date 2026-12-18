/**
 * The kit's dev-only parts (the registry, the capture fixtures, the gallery) must never reach the
 * production bundle or Tailwind's CSS. Two source-level checks: no app source imports them, and
 * index.css keeps them out of Tailwind's sources.
 */
import { describe, expect, it } from 'vitest'
import galleryHtml from '../../kit-gallery.html?raw'
import viteConfig from '../../vite.config.ts?raw'

const PROD = import.meta.glob<string>(
  [
    '../**/*.{ts,tsx}',
    '!../**/*.test.{ts,tsx}',
    '!../test/**',
    '!./registry/**',
    '!./capture/**',
    '!./gallery/**',
  ],
  { query: '?raw', import: 'default', eager: true }
)

const INDEX_CSS = import.meta.glob<string>('../index.css', {
  query: '?raw',
  import: 'default',
  eager: true,
})

const DEV_ONLY = ['kit/registry', 'kit/capture', 'kit/gallery']

/** Join a src-relative folder and a relative specifier, POSIX style. */
function joinPosix(dir: string, spec: string): string {
  const out: string[] = dir === '' ? [] : dir.split('/')
  for (const part of spec.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return out.join('/')
}

/** True when `specifier`, imported from the src-relative `fromPath`, lands in a dev-only folder. */
function resolvesIntoDevOnly(fromPath: string, specifier: string): boolean {
  let resolved: string
  if (specifier.startsWith('@/')) {
    resolved = joinPosix('', specifier.slice(2))
  } else if (specifier.startsWith('.')) {
    const dir = fromPath.split('/').slice(0, -1).join('/')
    resolved = joinPosix(dir, specifier)
  } else {
    return false
  }
  return DEV_ONLY.some((d) => resolved === d || resolved.startsWith(`${d}/`))
}

/**
 * Turn a glob key into a src-relative path. Vite keys a file relative to this test's folder
 * (src/kit): '../x/Y.tsx' for the rest of src, but './Tile.tsx' for a file inside src/kit itself.
 */
function srcRelative(key: string): string {
  if (key.startsWith('./')) return `kit/${key.slice(2)}`
  return key.replace(/^\.\.\//, '')
}

/**
 * Type-only statements: `verbatimModuleSyntax` erases them, so they cannot enter the bundle. Anchored
 * to a line start and limited to a `{…}` list, `* as X`, `*` or one name, so prose or a type alias
 * that says "export type" never swallows the value import after it.
 */
const TYPE_ONLY =
  /^[ \t]*(?:import|export)[ \t]+type\b\s*(?:\{[^}]*\}|\*\s*as\s+\w+|\*|\w+)\s*from\s*['"][^'"]+['"]/gm
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g

function specifiersOf(source: string): string[] {
  const kept = source.replace(TYPE_ONLY, '')
  return [...kept.matchAll(SPECIFIER)].map((m) => m[1] as string)
}

describe('dev-only kit folders', () => {
  it('resolves relative and alias specifiers into the dev-only folders', () => {
    expect(resolvesIntoDevOnly('components/A.tsx', '../kit/registry')).toBe(true)
    expect(resolvesIntoDevOnly('kit/Tile.tsx', './registry/index')).toBe(true)
    expect(resolvesIntoDevOnly('components/lodging/X.tsx', './registry')).toBe(false)
    expect(resolvesIntoDevOnly('pages/P.tsx', '@/kit/gallery/KitGallery')).toBe(true)
  })

  it('maps real glob keys, including files inside src/kit, to src-relative paths', () => {
    expect(srcRelative('./Tile.tsx')).toBe('kit/Tile.tsx')
    expect(srcRelative('../components/A.tsx')).toBe('components/A.tsx')
    expect(resolvesIntoDevOnly(srcRelative('./Tile.tsx'), './registry')).toBe(true)
    expect(resolvesIntoDevOnly(srcRelative('./sub/X.tsx'), '../registry')).toBe(true)
    // The scan really does see files inside src/kit under './' keys.
    expect(Object.keys(PROD).some((k) => k.startsWith('./'))).toBe(true)
  })

  it('ignores type-only imports, which the build erases', () => {
    expect(specifiersOf(`import type { KitEntry } from './registry/types'`)).toEqual([])
    expect(specifiersOf(`export type { KitEntry } from './registry/types'`)).toEqual([])
    expect(
      specifiersOf(`import { type KitEntry, entries } from './registry'`).length
    ).toBeGreaterThan(0)
    expect(
      specifiersOf(`import type {\n  KitEntry,\n  KitFamily,\n} from './registry/types'`)
    ).toEqual([])
    expect(specifiersOf(`import type KitEntry from './registry/types'`)).toEqual([])
  })

  it('strips only whole type-only statements, never a value import after them', () => {
    // Prose that reads "export type" must not swallow the value import that follows it.
    expect(
      specifiersOf(
        `/** we export type guards below */\nimport { KIT_REGISTRY } from '@/kit/registry'`
      )
    ).toEqual(['@/kit/registry'])
    // Nor may a quote-free type alias.
    expect(specifiersOf(`export type X = { a: number }\nimport { y } from './registry'`)).toEqual([
      './registry',
    ])
  })

  it('imports nothing from the registry, capture or gallery in any app source', () => {
    const offenders: string[] = []
    for (const [key, source] of Object.entries(PROD)) {
      const fromPath = srcRelative(key)
      for (const spec of specifiersOf(source)) {
        if (resolvesIntoDevOnly(fromPath, spec)) offenders.push(`${fromPath} → ${spec}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it("keeps the dev-only folders out of Tailwind's sources", () => {
    const css = Object.values(INDEX_CSS)[0] as string
    // Prettier picks the quote style, so either quote counts as the directive.
    for (const path of [
      './kit/registry',
      './kit/capture',
      './kit/gallery',
      '../kit-gallery.html',
      '../scripts/kit-fingerprint.ts',
    ]) {
      const quoted = path.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
      expect(css).toMatch(new RegExp(`^@source not (['"])${quoted}\\1;$`, 'm'))
    }
  })

  it('serves the gallery from its own page, which the build does not list', () => {
    expect(galleryHtml).toContain('/src/kit/gallery/main.tsx')
    expect(viteConfig).not.toContain('kit-gallery')
    // An `input` key under build.rolldownOptions would make the build list a second page.
    expect(viteConfig).not.toMatch(/\binput\s*:/)
  })
})
