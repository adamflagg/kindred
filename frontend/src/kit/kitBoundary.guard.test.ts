/**
 * The app-wide design kit (docs/reference/design-language.md) depends on no module: a kit file that
 * imports from a module folder (components/, pages/, layouts/, config/, hooks/, contexts/, services/,
 * providers/, tours/ or help/), statically or with a dynamic import(), would make the kit carry one
 * module's words, state or tokens into every other module (the lodging-token import the kit once had).
 * Source-level, like the other *.guard tests: what matters is the import, not a render.
 */
import { describe, expect, it } from 'vitest'

const SOURCES = import.meta.glob<string>(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** The folders that hold a module's code, words or state: the kit may import none of them. */
const MODULE_DIRS = [
  'components',
  'pages',
  'layouts',
  'config',
  'hooks',
  'contexts',
  'services',
  'providers',
  'tours',
  'help',
]

/**
 * An import (alias or relative) that reaches into a module folder: `from '…'` (an import or a
 * re-export), a side-effect `import '…'`, or a dynamic `import('…')`.
 */
const MODULE_IMPORT = new RegExp(
  `(?:\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\bimport\\s+)['"](?:@/|(?:\\.\\./)+)(?:${MODULE_DIRS.join('|')})/`
)

function importsAModule(source: string): boolean {
  return MODULE_IMPORT.test(source)
}

describe('importsAModule', () => {
  it.each([
    ["import { x } from '../components/a'"],
    ["import { x } from '@/pages/a'"],
    ["import { useX } from '../hooks/useX'"],
    ["import { Ctx } from '../../contexts/Ctx'"],
    ["import { api } from '@/services/api'"],
    ["import { P } from '../providers/P'"],
    ["import { tour } from '../tours/definitions/t'"],
    ["import keys from '../help/helpKeys.json'"],
    ["const Page = lazy(() => import('../pages/Page'))"],
    ["const m = await import(\n  '../services/api'\n)"],
    ["import '../layouts/global.css'"],
    ["export { x } from '../config/x'"],
  ])('flags %s', (source) => {
    expect(importsAModule(source)).toBe(true)
  })

  it.each([
    ["import { cn } from '../utils/cn'"],
    ["import type { Row } from '../types/api-generated'"],
    ["import { Modal } from './Modal'"],
    ["const Lazy = lazy(() => import('./Modal'))"],
  ])('leaves %s alone', (source) => {
    expect(importsAModule(source)).toBe(false)
  })
})

describe('the kit depends on no module', () => {
  it('reads the kit sources (the glob is not empty)', () => {
    expect(Object.keys(SOURCES)).toContain('./Picker.tsx')
    expect(Object.keys(SOURCES)).toContain('./Modal.tsx')
    expect(Object.keys(SOURCES)).toContain('./ReportTable.tsx')
    expect(Object.keys(SOURCES)).toContain('./WeekCard.tsx')
    expect(Object.keys(SOURCES)).toContain('./SentenceParts.tsx')
    expect(Object.keys(SOURCES)).toContain('./useReportExport.ts')
  })

  it('imports nothing from a module folder', () => {
    const offenders = Object.entries(SOURCES)
      .filter(([, source]) => importsAModule(source))
      .map(([path]) => path)
    expect(offenders).toEqual([])
  })
})

/**
 * No module keeps a `common/` folder (owner 2026-12-17): a look is a kit export even when only one
 * module uses it, and logic stays in a folder named for what it is.
 */
const COMMON = import.meta.glob<string>(['../**/common/**/*.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
})
const CAMPERSHIPS = import.meta.glob<string>(['../components/camperships/**/*.tsx'], {
  query: '?raw',
  import: 'default',
})

describe('no module keeps a common folder (owner 2026-12-17)', () => {
  it('reaches the module folders (the glob is live)', () => {
    expect(Object.keys(CAMPERSHIPS).length).toBeGreaterThan(0)
  })

  it('finds no file under a folder named common', () => {
    expect(Object.keys(COMMON)).toEqual([])
  })
})
