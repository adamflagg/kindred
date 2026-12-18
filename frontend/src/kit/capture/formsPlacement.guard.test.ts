/**
 * Kit capture 09 (rule R2, app-wide as INDEX R10): a kit Checkbox or Radio takes its look from `look`,
 * and its `className` carries PLACEMENT ONLY (margins, width, flex and grid placement, alignment),
 * appended after the look. A face class passed through `className` would be a look the registry never
 * sees. Source-level, like the other *.guard tests.
 */
import { describe, expect, it } from 'vitest'

const SOURCES = import.meta.glob<string>(
  ['../../**/*.tsx', '!../../**/*.test.tsx', '!../../kit/**'],
  { query: '?raw', import: 'default', eager: true }
)

/**
 * A Checkbox or Radio tag up to its literal className. `=>` is read past, so an arrow-function prop
 * (`onChange={() => …}`) does not end the tag early and skip the className.
 */
const CALL = /<(Checkbox|Radio)\b(?:=>|[^>])*?\bclassName="([^"]*)"/g
/** A Checkbox or Radio tag whose className is an expression, which this guard cannot read. */
const DYNAMIC = /<(?:Checkbox|Radio)\b(?:=>|[^>])*?\bclassName=\{/g

const PLACEMENT =
  /^(?:sm:)?(?:-?m[trblxy]?-\S+|w-\S+|min-w-\S+|max-w-\S+|flex-1|flex-none|shrink-0|grow|self-\S+|col-span-\S+|align-\S+)$/

function offenders(): string[] {
  const found: string[] = []
  for (const [path, source] of Object.entries(SOURCES))
    for (const match of source.matchAll(CALL))
      for (const token of (match[2] ?? '').split(/\s+/).filter(Boolean))
        if (!PLACEMENT.test(token))
          found.push(`${path}: <${String(match[1])}> className "${token}"`)
  return found
}

describe('forms placement', () => {
  it('reads the app sources outside the kit', () => {
    const paths = Object.keys(SOURCES)
    expect(paths.length).toBeGreaterThan(400)
    expect(paths).toContain('../../components/admin/users/RoleDrawer.tsx')
    expect(paths.filter((path) => path.startsWith('../../kit/'))).toEqual([])
  })

  it('reads past arrow-function props to the className', () => {
    const read = Object.values(SOURCES).flatMap((source) =>
      [...source.matchAll(CALL)].map((match) => match[2])
    )
    // RoleDrawer's box has onChange={() => …} before its className.
    expect(read).toContain('mt-0.5')
    expect(read).toContain('m-0 align-[-1px]')
  })

  it('Checkbox and Radio call sites pass only placement through className', () => {
    expect(offenders()).toEqual([])
  })

  it('Checkbox and Radio call sites pass className as a literal, so the guard can read it', () => {
    const found = Object.entries(SOURCES).flatMap(([path, source]) =>
      [...source.matchAll(DYNAMIC)].map(() => path)
    )
    expect(found).toEqual([])
  })
})
