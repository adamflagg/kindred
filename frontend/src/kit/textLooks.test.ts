import { describe, expect, it } from 'vitest'
import { TEXT_LOOK, type TextLook } from './textLooks'

/** Each literal is the module token's value at the capture base, verbatim. Never tidy. */
const VALUE_WRAP = '[overflow-wrap:anywhere] break-words'
const PINNED: ReadonlyArray<readonly [TextLook, string]> = [
  ['amberNote', 'text-xs text-amber-700 dark:text-amber-400'],
  ['groupHeading', 'text-muted-foreground text-xs font-semibold tracking-wide uppercase'],
  ['okText', 'text-emerald-600 dark:text-emerald-400'],
  ['warnText', 'text-rose-700 dark:text-rose-300'],
  [
    'drawerSectionHead',
    'text-muted-foreground mb-2 text-[11px] font-semibold !tracking-[0.06em] uppercase',
  ],
  ['sectionCount', 'ml-1 font-medium opacity-70'],
  ['monoNote', 'text-muted-foreground font-mono text-xs'],
  ['oldValue', 'rounded bg-red-100 px-1.5 py-px dark:bg-red-900/35'],
  ['newValue', 'rounded bg-emerald-100 px-1.5 py-px dark:bg-emerald-900/35'],
  [
    'oldValueBlock',
    `rounded bg-red-100 px-1.5 py-px dark:bg-red-900/35 block max-h-[60vh] overflow-auto p-3 font-mono text-xs whitespace-pre-wrap ${VALUE_WRAP}`,
  ],
  [
    'newValueBlock',
    `rounded bg-emerald-100 px-1.5 py-px dark:bg-emerald-900/35 block max-h-[60vh] overflow-auto p-3 font-mono text-xs whitespace-pre-wrap ${VALUE_WRAP}`,
  ],
  ['valueWrap', VALUE_WRAP],
  ['valueClamp', 'line-clamp-3'],
]

describe('TEXT_LOOK', () => {
  it.each(PINNED)('%s is the captured string verbatim', (key, literal) => {
    expect(TEXT_LOOK[key]).toBe(literal)
  })

  it('every key is pinned', () => {
    expect(Object.keys(TEXT_LOOK).sort()).toEqual(PINNED.map(([k]) => k).sort())
  })
})
