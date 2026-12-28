import postcss, { type AtRule, type Declaration, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

import { KIT_FORM_SECTION } from '../kit/captionLooks'
import { REPORT_TITLE } from '../kit/reportStyles'
import { TEXT_LOOK } from '../kit/textLooks'
import { KIT_CARD_HEADING, KIT_HERO_TITLE, KIT_SUBHEAD } from '../kit/tokens'

/**
 * Headings of 14px and under are set like the words around them; larger ones keep the serif
 * (owner, 2026-12-23, #2954). jsdom has no cascade layers, so this reads the two sheets themselves.
 */
const SHEETS = import.meta.glob<string>(['../index.css', './fonts.css'], {
  query: '?raw',
  import: 'default',
  eager: true,
})
const sheet = (path: string) => {
  const text = SHEETS[path]
  if (!text) throw new Error(`no ${path}`)
  return postcss.parse(text)
}
const SOURCES = import.meta.glob<string>(
  ['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!../kit/{registry,capture,gallery}/**'],
  { query: '?raw', import: 'default', eager: true }
)

const layerOf = (rule: Rule): string | null => {
  for (let up = rule.parent; up; up = up.parent as Rule['parent'])
    if (up.type === 'atrule' && (up as AtRule).name === 'layer') return (up as AtRule).params
  return null
}
const headingRules = (path: string): Rule[] => {
  const out: Rule[] = []
  sheet(path).walkRules(/(^|[\s,(])h[1-6]\b/, (r) => void out.push(r))
  return out
}
const decl = (rule: Rule, prop: string) =>
  rule.nodes.find((n): n is Declaration => n.type === 'decl' && n.prop === prop)?.value

const smallRule = () =>
  headingRules('../index.css').find((r) => decl(r, 'font-family') === 'inherit')
const isSmall = (tag: string, className: string) => {
  const el = document.createElement(tag)
  el.className = className
  const rule = smallRule()
  return rule !== undefined && el.matches(rule.selector)
}

/** The size a class list sets at every width, in px; null when it leaves the heading's own size. */
const REM: Readonly<Record<string, number>> = {
  xs: 12,
  sm: 14,
  base: 16,
  lg: 18,
  xl: 20,
  '2xl': 24,
  '3xl': 30,
  '4xl': 36,
  '5xl': 48,
}
const sizeOf = (className: string): number | null => {
  for (const c of className.split(/\s+/)) {
    const named = /^text-(xs|sm|base|lg|[2-5]?xl)$/.exec(c)?.[1]
    if (named !== undefined) return REM[named] ?? null
    const px = /^text-\[([\d.]+)(px|rem|em)\]$/.exec(c)
    if (px) return Number(px[1]) * (px[2] === 'px' ? 1 : 16)
  }
  return null
}

/** Whether a heading with these classes should take the small rule. */
const wantsSmall = (className: string): boolean => {
  const size = sizeOf(className)
  const wider = className.match(/(?<=(^|\s)(sm|md|lg|xl|2xl):)text-\S+/g) ?? []
  return size !== null && size <= 14 && !wider.some((c) => (sizeOf(c) ?? 0) > 14)
}

/** The shared looks a heading takes its classes from by name. */
const SHARED: Readonly<Record<string, string>> = {
  KIT_CARD_HEADING,
  KIT_FORM_SECTION,
  KIT_HERO_TITLE,
  KIT_SUBHEAD,
  REPORT_TITLE,
  'TEXT_LOOK.groupHeading': TEXT_LOOK.groupHeading,
}

describe('heading styles', () => {
  it('every heading rule sits in the base layer, so a class on the heading wins', () => {
    const outside = ['../index.css', './fonts.css'].flatMap((path) =>
      headingRules(path)
        .filter((r) => layerOf(r) !== 'base')
        .map((r) => `${path}: ${r.selector.replace(/\s+/g, ' ')}`)
    )
    expect(outside).toEqual([])
  })

  it.each(['text-sm', 'text-xs', 'text-[14px]', 'text-[13.5px]', 'text-[12.5px]', 'text-[11px]'])(
    '%s takes the type of the words around it',
    (size) => {
      for (const tag of ['h1', 'h2', 'h3'])
        expect(isSmall(tag, `mb-2 ${size} font-semibold`), tag).toBe(true)
    }
  )

  it('sets the family, spacing and letterforms, not only the family', () => {
    const rule = smallRule()
    expect(rule).toBeDefined()
    for (const prop of ['font-family', 'letter-spacing', 'font-feature-settings'])
      expect(decl(rule!, prop), prop).toBe('inherit')
  })

  it.each([
    '',
    'text-base',
    'text-lg',
    'text-xl',
    'text-[16px]',
    'text-[14.5px]',
    'text-stone-900',
  ])('"%s" keeps the serif', (size) => {
    expect(smallRule()).toBeDefined()
    for (const tag of ['h1', 'h2', 'h3']) expect(isSmall(tag, size), tag).toBe(false)
  })

  it('a title that grows past 14px on a desktop asks for the serif by name and keeps it', () => {
    expect(smallRule()).toBeDefined()
    expect(isSmall('h3', 'font-display text-sm font-bold sm:text-base')).toBe(false)
  })

  it.each(['xl:text-base', '2xl:text-lg', 'md:text-4xl', 'sm:text-[16px]', 'lg:text-[14.5px]'])(
    'counts a heading that is 14px and then %s as a title',
    (grown) => {
      expect(wantsSmall(`text-sm font-bold ${grown}`)).toBe(false)
      expect(wantsSmall('text-sm font-bold sm:text-[13px]')).toBe(true)
    }
  )

  // In the three searches below, a heading the kit cuts, `<Cut as="h3" … />`, counts too.
  it('every heading written in the app falls on the side its size says', () => {
    const wrong: string[] = []
    let small = 0
    for (const [path, text] of Object.entries(SOURCES))
      for (const [, tag = '', className = ''] of text.matchAll(
        /<(?:Cut\b[^>]*?\bas=")?(h[1-3])\b[^>]*?className="([^"]*)"/g
      )) {
        const want = wantsSmall(className)
        if (want) small += 1
        if (isSmall(tag, className) !== want) wrong.push(`${path}: ${className}`)
      }
    expect(wrong).toEqual([])
    // The search still finds some. The number falls as headings move to the kit's own.
    expect(small).toBeGreaterThan(10)
  })

  it('so does every heading whose classes come from a named look or a tag table', () => {
    const wrong: string[] = []
    let named = 0
    let tabled = 0
    const check = (path: string, tag: string, className: string) => {
      if (isSmall(tag, className) !== wantsSmall(className)) wrong.push(`${path}: ${className}`)
    }
    for (const [path, text] of Object.entries(SOURCES)) {
      // `<h3 className={LOOK}>` and `<h2 className={`${LOOK} more`}>`
      for (const [, tag = '', whole, name = whole ?? '', rest = ''] of text.matchAll(
        /<(?:Cut\b[^>]*?\bas=")?(h[1-3])\b[^>]*?className=\{(?:([A-Z][\w.]*)\}|`\$\{([A-Z][\w.]*)\}([^`$]*)`)/g
      )) {
        const own = new RegExp(`const ${name} =\\s*'([^']*)'`).exec(text)?.[1]
        const look = SHARED[name] ?? own
        named += 1
        if (look === undefined) wrong.push(`${path}: ${name} is not a look this test knows`)
        else check(path, tag, look + rest)
      }
      // `{ tag: 'h3', className: '...' }`
      for (const [, tag = '', className = ''] of text.matchAll(
        /tag: '(h[1-3])',\s*className: '([^']*)'/g
      )) {
        tabled += 1
        check(path, tag, className)
      }
    }
    expect(wrong).toEqual([])
    expect(named).toBeGreaterThan(20)
    // Few are left: the loading, empty and failed notes no longer keep a table of headings.
    expect(tabled).toBeGreaterThan(0)
  })

  it('and every heading whose classes are worked out in place', () => {
    const wrong: string[] = []
    let worked = 0
    for (const [path, text] of Object.entries(SOURCES))
      // `<h3 className={`text-sm ${tone}`}>` and `<h1 className={on ? 'text-lg' : 'text-xl'}>`: every string in it at once
      for (const [, tag = '', expression = ''] of text.matchAll(
        /<(?:Cut\b[^>]*?\bas=")?(h[1-3])\b[^>]*?className=\{([^A-Z][\s\S]*?)\}\s*(?:\/?>|[a-z][\w-]*=)/g
      )) {
        if (/^`\$\{[A-Z][\w.]*\}[^`$]*`$/.test(expression.trim())) continue // a named look, checked above
        const className = expression.replace(/[`'"${}?:()]/g, (c) => (c === ':' ? c : ' '))
        worked += 1
        if (isSmall(tag, className) !== wantsSmall(className))
          wrong.push(`${path}: ${className.replace(/\s+/g, ' ')}`)
      }
    expect(wrong).toEqual([])
    expect(worked).toBeGreaterThan(6)
  })

  it("the kit's small headings need no important modifier, and its larger sans title says so itself", () => {
    expect(isSmall('h2', KIT_CARD_HEADING)).toBe(true)
    expect(isSmall('h3', KIT_FORM_SECTION)).toBe(true)
    for (const look of [KIT_CARD_HEADING, KIT_HERO_TITLE, TEXT_LOOK.drawerSectionHead])
      expect(look).not.toContain('!')
    expect(KIT_HERO_TITLE.split(' ')).toContain('font-sans')
  })
})
