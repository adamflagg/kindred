/**
 * The app-wide design kit (docs/reference/camperships-design-language.md) depends on no module: a
 * kit file that imports from components/, pages/, layouts/ or config/ would make the kit carry one
 * module's words or tokens into every other module (the lodging-token import the kit once had).
 * Source-level, like the other *.guard tests: what matters is the import, not a render.
 */
import { describe, expect, it } from 'vitest'

const SOURCES = import.meta.glob<string>(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** An import (alias or relative) that reaches into a module folder. */
const MODULE_IMPORT = /from\s+['"](?:@\/|(?:\.\.\/)+)(components|pages|layouts|config)\//

describe('the kit depends on no module', () => {
  it('reads the kit sources (the glob is not empty)', () => {
    expect(Object.keys(SOURCES)).toContain('./AidPicker.tsx')
    expect(Object.keys(SOURCES)).toContain('./Modal.tsx')
  })

  it('imports nothing from components/, pages/, layouts/ or config/', () => {
    const offenders = Object.entries(SOURCES)
      .filter(([, source]) => MODULE_IMPORT.test(source))
      .map(([path]) => path)
    expect(offenders).toEqual([])
  })
})
