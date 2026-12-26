/**
 * Kit capture 09 (rule R2, app-wide as INDEX R10): a kit Checkbox or Radio takes its look from `look`,
 * and its `className` carries PLACEMENT ONLY (margins, width, flex and grid placement, alignment),
 * appended after the look. A face class passed through `className` would be a look the registry never
 * sees. The same holds for a field: a `KIT_FIELD_LOOKS` look composed in a template literal is followed
 * by placement only, and so is a `KIT_CAPTION_LOOKS` caption look. The app's one field and one label (#3799)
 * are held to the same: placement, plus alignment for figures and a row layout for a label. Source-level,
 * like the other *.guard tests.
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

/** Field looks are composed in .ts module constants as well as in .tsx call sites. */
const FIELD_SOURCES = import.meta.glob<string>(
  ['../../**/*.{ts,tsx}', '!../../**/*.test.{ts,tsx}', '!../../kit/**'],
  { query: '?raw', import: 'default', eager: true }
)

/**
 * A field look inside a template literal's `${…}` (a ternary between looks included), and the literal
 * text after it up to the next `${` or the closing backtick. A bare `className={KIT_FIELD_LOOKS.x}` is
 * not a composition: no `${` opens it, so the JSX after it is never read as class tokens.
 */
const FIELD_COMPOSITION = /\$\{[^`{}]*?\bKIT_FIELD_LOOKS\.(\w+)\}\s+([^`$]*)/g

/** The same reading for a caption look (09c). */
const CAPTION_COMPOSITION = /\$\{[^`{}]*?\bKIT_CAPTION_LOOKS\.(\w+)\}\s+([^`$]*)/g

/** The one field and its label (`KIT_FIELD`, `KIT_FIELD_SEARCH`, `KIT_FIELD_AREA`, `KIT_FIELD_LABEL`), read the same way. */
const KIT_FIELD_COMPOSITION = /\$\{(KIT_FIELD(?:_SEARCH|_AREA|_LABEL)?)\}\s+([^`$]*)/g

/** What a site may add besides placement: aligned figures, a text area that grows to a cap, a label in a row. */
const FIELD_EXTRAS: Readonly<Record<string, RegExp>> = {
  KIT_FIELD: /^(?:text-right|text-center|tabular-nums)$/,
  KIT_FIELD_AREA: /^(?:field-sizing-content|max-h-\S+)$/,
  KIT_FIELD_LABEL: /^(?:flex|items-center|gap-\S+|whitespace-nowrap)$/,
}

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

function fieldOffenders(sources: Readonly<Record<string, string>>): string[] {
  const found: string[] = []
  for (const [path, source] of Object.entries(sources))
    for (const match of source.matchAll(FIELD_COMPOSITION))
      for (const token of (match[2] ?? '').split(/\s+/).filter(Boolean))
        if (!PLACEMENT.test(token))
          found.push(`${path}: KIT_FIELD_LOOKS.${String(match[1])} + "${token}"`)
  return found
}

function captionOffenders(sources: Readonly<Record<string, string>>): string[] {
  const found: string[] = []
  for (const [path, source] of Object.entries(sources))
    for (const match of source.matchAll(CAPTION_COMPOSITION))
      for (const token of (match[2] ?? '').split(/\s+/).filter(Boolean))
        if (!PLACEMENT.test(token))
          found.push(`${path}: KIT_CAPTION_LOOKS.${String(match[1])} + "${token}"`)
  return found
}

function kitFieldOffenders(sources: Readonly<Record<string, string>>): string[] {
  const found: string[] = []
  for (const [path, source] of Object.entries(sources))
    for (const match of source.matchAll(KIT_FIELD_COMPOSITION))
      for (const token of (match[2] ?? '').split(/\s+/).filter(Boolean))
        if (!PLACEMENT.test(token) && !FIELD_EXTRAS[String(match[1])]?.test(token))
          found.push(`${path}: ${String(match[1])} + "${token}"`)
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

  it('reads the field-look compositions, .ts module constants included', () => {
    expect(Object.keys(FIELD_SOURCES)).toContain('../../components/admin/lodging/lodgingStyles.ts')
    const read = Object.values(FIELD_SOURCES).flatMap((source) =>
      [...source.matchAll(FIELD_COMPOSITION)].map(
        (match) => `${String(match[1])}:${String(match[2]).trim()}`
      )
    )
    // EditPlan's split amounts; FeedbackModal's file picker; SubjectNoteEditor's ternary between two looks.
    expect(read).toContain('splitUnderline:w-[46px]')
    expect(read).toContain('file:w-full')
    expect(read).toContain('noteSaved:w-full')
  })

  it('field-look compositions append only placement', () => {
    expect(fieldOffenders(FIELD_SOURCES)).toEqual([])
  })

  it('reads the caption-look compositions, .ts module constants included', () => {
    const read = Object.values(FIELD_SOURCES).flatMap((source) =>
      [...source.matchAll(CAPTION_COMPOSITION)].map(
        (match) => `${String(match[1])}:${String(match[2]).trim()}`
      )
    )
    // AssignFamilyModal's two placement tokens.
    expect(read).toContain('column:w-[5.5rem] shrink-0')
    // SandboxIncomeCard's bare className={KIT_CAPTION_LOOKS.kv} is not a composition.
    expect(read.filter((entry) => entry.startsWith('kv:'))).toEqual([])
  })

  it('caption-look compositions append only placement', () => {
    expect(captionOffenders(FIELD_SOURCES)).toEqual([])
  })
  it('the one field and its label take only placement, aligned figures and a row (#3799)', () => {
    const read = Object.values(FIELD_SOURCES).flatMap((source) =>
      [...source.matchAll(KIT_FIELD_COMPOSITION)].map((match) => String(match[1]))
    )
    expect(read.length).toBeGreaterThan(50)
    expect(new Set(read)).toEqual(
      new Set(['KIT_FIELD', 'KIT_FIELD_SEARCH', 'KIT_FIELD_AREA', 'KIT_FIELD_LABEL'])
    )
    expect(kitFieldOffenders(FIELD_SOURCES)).toEqual([])
    expect(kitFieldOffenders({ 'a.tsx': '`${KIT_FIELD} bg-muted w-full font-mono`' })).toEqual([
      'a.tsx: KIT_FIELD + "bg-muted"',
      'a.tsx: KIT_FIELD + "font-mono"',
    ])
  })
})
