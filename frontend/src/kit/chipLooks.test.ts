import { describe, expect, it } from 'vitest'
import { CHIP_SHAPES, CHIP_TONES } from './chipLooks'
import { PILL } from './kitStyles'

const TONE_TOKEN =
  /^(dark:|hover:(bg|text|border)-|bg-(?!opacity)|text-(?!(xs|sm|base|\[))|border-(?!(\d|\[|current$)))/

const tokens = (s: string) => s.split(/\s+/).filter(Boolean)
const sortedSet = (s: string) => [...new Set(tokens(s))].sort().join(' ')
/** The shapes that are a chip with words in it, not a dot or the Audit Log's value highlight. */
const CHIPS = ['pill', 'row', 'soft', 'list', 'role', 'mark', 'count'] as const

/** One pill, plus a tiny square (owner, 2026-12-23, #3802). The sizes are the ones he picked on the running app. */
describe('chipLooks', () => {
  it('has the pill, its larger sizes for rows, names and lists, the square mark and the count, and what stays as it was', () => {
    expect(Object.keys(CHIP_SHAPES).sort()).toEqual(
      [...CHIPS, 'dot', 'dot-pulse', 'dot-pulse-lg', 'value'].sort()
    )
  })

  it('draws the pill as StatusPill does: 11.5/16, semibold, 1px by 8px, one line', () => {
    const status = tokens(PILL.red).filter((t) => !TONE_TOKEN.test(t))
    expect(tokens(CHIP_SHAPES.pill)).toEqual(expect.arrayContaining(status))
  })

  it.each([
    ['row', ['text-[13px]', 'leading-[18px]', 'font-semibold', 'px-2.5', 'py-1', 'rounded-full']],
    ['soft', ['text-xs', 'font-medium', 'px-2', 'py-px', 'rounded-full']],
    ['list', ['text-sm', 'leading-5', 'font-medium', 'px-2.5', 'py-0.5', 'rounded-full']],
    ['role', ['text-[13px]', 'leading-[18px]', 'font-medium', 'px-[9px]', 'py-px', 'rounded-full']],
    ['mark', ['text-[10px]', 'leading-[15px]', 'font-bold', 'px-1', 'rounded']],
    ['count', ['text-[11px]', 'leading-[17px]', 'font-bold', 'min-w-[17px]', 'rounded-full']],
  ] as const)('draws %s at the size he picked', (shape, expected) => {
    expect(tokens(CHIP_SHAPES[shape])).toEqual(expect.arrayContaining([...expected]))
  })

  it.each(CHIPS)(
    'never lets a %s lose room to a long name beside it, or inherit its type',
    (shape) => {
      expect(tokens(CHIP_SHAPES[shape])).toEqual(
        expect.arrayContaining(['shrink-0', 'font-sans', 'normal-case', 'tracking-normal'])
      )
    }
  )

  it('keeps every colour token out of the shapes', () => {
    for (const [key, value] of Object.entries(CHIP_SHAPES)) {
      const colour = tokens(value).filter((t) => TONE_TOKEN.test(t))
      expect(colour, key).toEqual([])
    }
  })

  it("keeps tones to colour tokens, plus the outline's border and a dot's pulse", () => {
    for (const [key, value] of Object.entries(CHIP_TONES)) {
      const stray = tokens(value).filter((t) => {
        if (TONE_TOKEN.test(t)) return false
        if (t === 'border' && key === 'line') return false
        if (t === 'animate-pulse' && key.endsWith('-pulse')) return false
        return true
      })
      expect(stray, key).toEqual([])
    }
  })

  it('shares one shade per colour with StatusPill', () => {
    for (const tone of ['red', 'amber', 'ok', 'sky', 'purple', 'stone', 'line'] as const)
      expect(tokens(PILL[tone]), tone).toEqual(expect.arrayContaining(tokens(CHIP_TONES[tone])))
  })

  // A card that stays pale in dark mode (Pre-Check's red and amber cards, Check Bunking's cabin rows): the
  // dark paint there is pale ink on a pale tint, and the number can't be read.
  it.each(['red', 'amber'] as const)(
    'keeps %s in its light shade on a card that stays pale',
    (tone) => {
      const light = tokens(CHIP_TONES[tone]).filter((t) => !t.startsWith('dark:'))
      expect(tokens(CHIP_TONES[`${tone}-on-light`])).toEqual(light)
    }
  )

  it('has one green, one red, one blue, one purple and one grey', () => {
    const paint = Object.entries(CHIP_TONES)
      .filter(([key]) => !/^(dot|value)-|-on-(dark|light)$/.test(key))
      .map(([, value]) => tokens(value).find((t) => t.startsWith('bg-')) ?? '')
    const hues = paint
      .map((bg) => /-(\w+)-\d{2,3}/.exec(bg)?.[1] ?? /^bg-(\w+)-/.exec(bg)?.[1])
      .filter((h) => h !== undefined)
    expect(new Set(hues).size).toBe(hues.length)
    for (const gone of [
      'rose',
      'emerald',
      'green',
      'blue',
      'violet',
      'slate',
      'gray',
      'bark',
      'yellow',
    ])
      expect(hues, gone).not.toContain(gone)
  })

  it('never names one token set twice', () => {
    const shapeSets = Object.values(CHIP_SHAPES).map(sortedSet)
    expect(new Set(shapeSets).size).toBe(shapeSets.length)
    const toneSets = Object.values(CHIP_TONES).map(sortedSet)
    expect(new Set(toneSets).size).toBe(toneSets.length)
  })

  it('leaves the status dots and the value highlight exactly as they were', () => {
    expect(CHIP_SHAPES['dot']).toBe('h-2 w-2 rounded-full')
    expect(CHIP_SHAPES['dot-pulse']).toBe('h-2 w-2 animate-pulse rounded-full')
    expect(CHIP_SHAPES['dot-pulse-lg']).toBe('h-2.5 w-2.5 animate-pulse rounded-full')
    expect(CHIP_SHAPES['value']).toBe('rounded px-1.5 py-px')
    expect(CHIP_TONES['dot-amber']).toBe('bg-amber-500')
    expect(CHIP_TONES['dot-queued']).toBe('bg-amber-400 dark:bg-amber-500')
    expect(CHIP_TONES['dot-remaining']).toBe('bg-teal-400 dark:bg-teal-500')
    expect(CHIP_TONES['dot-solver']).toBe('bg-primary')
    expect(CHIP_TONES['dot-cool']).toBe('bg-blue-500')
    expect(CHIP_TONES['dot-warm']).toBe('bg-green-500')
    expect(CHIP_TONES['dot-hot-pulse']).toBe('animate-pulse bg-orange-500')
    expect(CHIP_TONES['dot-blazing-pulse']).toBe('animate-pulse bg-red-500')
    expect(CHIP_TONES['value-before']).toBe('bg-red-100 dark:bg-red-900/35')
    expect(CHIP_TONES['value-after']).toBe('bg-emerald-100 dark:bg-emerald-900/35')
  })
})
