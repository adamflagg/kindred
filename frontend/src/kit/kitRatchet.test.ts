import { describe, expect, it } from 'vitest'

import {
  compare,
  countHits,
  countProvisional,
  exemptHits,
  KIT_REPLACEMENT,
  MEASURES,
  SOURCE_MEASURES,
  type Baseline,
} from './kitRatchet'

const empty = (): Baseline => ({
  nativeSelect: {},
  listboxImport: {},
  rawTable: {},
  csvBypass: {},
  darkUnpaired: {},
  nativeDetails: {},
  rawKbd: {},
  rawDl: {},
  chartColor: {},
  rawSpinner: {},
  rawNavLink: {},
  rawPageBand: {},
  rawCard: {},
  windowConfirm: {},
  toastImport: {},
  nativeCheck: {},
  globalButtonClass: {},
  rawSup: {},
  rawDateFormat: {},
  handStyledButton: {},
  handStyledBox: {},
  provisional: {},
})

describe('countHits', () => {
  it('counts each native select, and not a word that starts with select', () => {
    expect(countHits('nativeSelect', '<select value={a}>\n<select\n  value={b}>', 'a.tsx')).toBe(2)
    expect(countHits('nativeSelect', '<selectable />', 'a.tsx')).toBe(0)
  })

  it('counts a captured NativeSelect use as a native select', () => {
    expect(countHits('nativeSelect', '<NativeSelect look="chartZoom">', 'a.tsx')).toBe(1)
    expect(countHits('nativeSelect', '<NativeSelect\n  look="x"/>', 'a.tsx')).toBe(1)
  })

  it('does not count the NativeSelect kit file itself', () => {
    expect(exemptHits('nativeSelect', 'kit/NativeSelect.tsx', 1)).toBe(0)
  })

  it('counts a Headless UI Listbox import once per file', () => {
    expect(
      countHits(
        'listboxImport',
        "import { Listbox, ListboxButton } from '@headlessui/react'",
        'a.tsx'
      )
    ).toBe(1)
    expect(countHits('listboxImport', "import { Dialog } from '@headlessui/react'", 'a.tsx')).toBe(
      0
    )
  })

  it('counts an import of the captured ListPicker as a Listbox import', () => {
    expect(
      countHits(
        'listboxImport',
        "import { ListPicker, ListPickerButton } from '../kit/ListPicker'",
        'a.tsx'
      )
    ).toBe(1)
  })

  it('does not count the ListPicker kit file itself', () => {
    expect(exemptHits('listboxImport', 'kit/ListPicker.tsx', 1)).toBe(0)
  })

  it('counts each raw table, and not a word that starts with table', () => {
    expect(countHits('rawTable', '<table className="x">\n<table>', 'a.tsx')).toBe(2)
    expect(countHits('rawTable', '<tableau />', 'a.tsx')).toBe(0)
  })

  it('counts a CSV download that does not go through the kit button', () => {
    const bypass = "import { downloadCsv } from '../utils/csvExport'\ndownloadCsv(content, name)"
    expect(countHits('csvBypass', bypass, 'a.tsx')).toBe(1)
    expect(
      countHits('csvBypass', `import { CsvButton } from '../kit/CsvButton'\n${bypass}`, 'a.tsx')
    ).toBe(0)
    expect(
      countHits(
        'csvBypass',
        `import { useReportExport } from './useReportExport'\n${bypass}`,
        'a.tsx'
      )
    ).toBe(0)
  })

  it('does not count a file that only borrows a helper from the CSV module', () => {
    expect(countHits('csvBypass', "import { slugify } from '../utils/csvExport'", 'a.tsx')).toBe(0)
  })

  it('counts a renamed downloadCsv import as a bypass unless the file uses the kit', () => {
    const renamed =
      "import { buildCsvContent, downloadCsv as save } from '../../utils/csvExport'\nsave(content, name)"
    expect(countHits('csvBypass', renamed, 'a.tsx')).toBe(1)
    expect(countHits('csvBypass', `${renamed}\n<CsvButton onDownload={x} />`, 'a.tsx')).toBe(0)
    expect(
      countHits(
        'csvBypass',
        `import { useReportExport } from './useReportExport'\n${renamed}`,
        'a.ts'
      )
    ).toBe(0)
  })

  it('counts the JSX measures only in .tsx files', () => {
    expect(countHits('nativeSelect', "const html = '<select>'", 'a.ts')).toBe(0)
    expect(countHits('rawTable', "const html = '<table>'", 'a.ts')).toBe(0)
    expect(countHits('rawTable', '<table>', 'a.tsx')).toBe(1)
  })

  it('does not count a raw part named in a comment', () => {
    const prose = [
      '// a native <select> would lose the kit styling',
      '/* the old <table> layout,',
      '   and a second <select> */',
      '{/* <table> */}',
      "// import { Listbox } from '@headlessui/react'",
      "// import { downloadCsv } from '../utils/csvExport'; downloadCsv(a, b)",
    ].join('\n')
    for (const measure of ['nativeSelect', 'listboxImport', 'rawTable', 'csvBypass'] as const)
      expect(countHits(measure, prose, 'a.tsx')).toBe(0)
  })

  it('still counts a raw part after a string or regex that contains //', () => {
    expect(
      countHits('nativeSelect', "const url = 'https://example.org'; const el = <select />", 'a.tsx')
    ).toBe(1)
    expect(countHits('rawTable', '<a href="https://example.org/a//b" /><table>', 'a.tsx')).toBe(1)
    expect(countHits('rawTable', 'const u = `//${host}/x`; const el = <table />', 'a.tsx')).toBe(1)
    expect(countHits('rawTable', 'const re = /https?:\\/\\//; const el = <table />', 'a.tsx')).toBe(
      1
    )
    expect(
      countHits('nativeSelect', 'const q = "it\'s // fine"; const el = <select />', 'a.tsx')
    ).toBe(1)
  })

  it('still counts a raw part after a // or /* in JSX text, which is text, not a comment', () => {
    expect(countHits('nativeSelect', 'const el = <p>see http://x <select /></p>', 'a.tsx')).toBe(1)
    expect(countHits('rawTable', 'const el = <div>// not a note <table /></div>', 'a.tsx')).toBe(1)
    expect(countHits('rawTable', 'const el = <div>a /* b <table /> c */ d</div>', 'a.tsx')).toBe(1)
  })
})

describe('countHits darkUnpaired', () => {
  const dark = (source: string, path = 'x.tsx') => countHits('darkUnpaired', source, path)

  it('counts a light palette colour with no dark: partner', () => {
    expect(dark('<p className="text-red-700">a</p>')).toBe(1)
    expect(dark('<p className="text-red-700 bg-amber-50 border-sky-200">a</p>')).toBe(3)
  })

  it('does not count a light colour paired with the same prefix and family', () => {
    expect(dark('<p className="text-red-700 dark:text-red-400">a</p>')).toBe(0)
  })

  it('counts a light colour whose dark: partner is another family or another prefix', () => {
    expect(dark('<p className="text-red-700 dark:text-emerald-400">a</p>')).toBe(1)
    expect(dark('<p className="bg-red-100 dark:text-red-300">a</p>')).toBe(1)
  })

  it('pairs white and black with any dark: class of the same prefix', () => {
    expect(dark("const c = cn('bg-white', 'dark:bg-stone-900')")).toBe(0)
    expect(dark('<p className="bg-white dark:text-stone-100">a</p>')).toBe(1)
    expect(dark('<p className="text-black">a</p>')).toBe(1)
  })

  it('pairs a class in one cn() argument with its partner in a sibling argument', () => {
    expect(dark("cn('bg-red-100 text-red-700', 'dark:bg-red-900', 'dark:text-red-300')")).toBe(0)
    // Fix round 1 (I2): a partner behind `&&` may be absent, so it no longer pairs bg-red-100.
    expect(
      dark("cn('bg-red-100 text-red-700', isOpen && 'dark:bg-red-900', 'dark:text-red-300')")
    ).toBe(1)
    expect(dark("clsx('border-sky-200', { 'dark:border-sky-800': true })")).toBe(0)
  })

  it('pairs across ${} interpolation in a template literal', () => {
    expect(dark('const c = `bg-amber-50 ${x} dark:bg-amber-950`', 'x.ts')).toBe(0)
    expect(dark('<p className={`bg-amber-50 ${x} dark:bg-amber-950`}>a</p>')).toBe(0)
    expect(dark('const c = `bg-amber-50 ${x} text-sky-700`', 'x.ts')).toBe(2)
  })

  it('pairs a variant light class with dark:<variant>: or plain dark:', () => {
    expect(dark('<p className="hover:bg-red-100 dark:hover:bg-red-900">a</p>')).toBe(0)
    expect(dark('<p className="hover:bg-red-100 dark:bg-red-900">a</p>')).toBe(0)
    expect(dark('<p className="hover:bg-red-100">a</p>')).toBe(1)
  })

  it('keeps an opacity suffix on the same class', () => {
    expect(dark('<p className="bg-red-100/50 dark:bg-red-900/40">a</p>')).toBe(0)
    expect(dark('<p className="bg-red-100/50">a</p>')).toBe(1)
  })

  it('pairs a light colour with an arbitrary dark: value that names its family', () => {
    expect(
      dark(
        '<p className="bg-amber-50 dark:bg-[color-mix(in_oklab,var(--color-amber-900)_30%,x)]">a</p>'
      )
    ).toBe(0)
  })

  it('does not count an arbitrary light value, which is not a palette class', () => {
    expect(
      dark(
        '<p className="bg-[color-mix(in_oklab,var(--color-amber-100)_22%,var(--color-card))]">a</p>'
      )
    ).toBe(0)
  })

  it('never counts a dark: class as a light one', () => {
    expect(
      dark('<p className="dark:bg-red-900 dark:hover:text-red-300 md:dark:border-sky-800">a</p>')
    ).toBe(0)
  })

  it('does not count a colour named in a comment', () => {
    expect(dark('// text-red-700')).toBe(0)
    expect(dark('/* bg-amber-50 */ const x = 1\n{/* border-sky-200 */}')).toBe(0)
  })

  it('counts in .ts files, where style tokens live', () => {
    expect(dark("const T = 'border-sky-200'", 'x.ts')).toBe(1)
    expect(dark("const T = 'border-sky-200 dark:border-sky-800'", 'x.ts')).toBe(0)
  })

  it('does not pair across separate string literals outside a call or attribute', () => {
    expect(dark("const A = 'bg-red-100'\nconst B = 'dark:bg-red-900'", 'x.ts')).toBe(1)
  })

  it('counts every prefix and family the spec names, and not a non-colour utility', () => {
    const light = [
      'bg-red-50',
      'text-orange-950',
      'border-amber-200',
      'ring-yellow-300',
      'divide-lime-100',
      'outline-green-500',
      'fill-emerald-600',
      'stroke-teal-700',
      'bg-cyan-100',
      'bg-blue-100',
      'bg-indigo-100',
      'bg-violet-100',
      'bg-purple-100',
      'bg-fuchsia-100',
      'bg-pink-100',
      'bg-rose-100',
      'bg-slate-100',
      'bg-gray-100',
      'bg-zinc-100',
      'bg-neutral-100',
      'bg-stone-100',
      'bg-sky-100',
      'text-white',
      'border-black',
    ]
    expect(dark(`const T = '${light.join(' ')}'`, 'x.ts')).toBe(light.length)
    expect(
      dark("const T = 'text-sm border-2 ring-1 bg-card text-forest-800 outline-none'", 'x.ts')
    ).toBe(0)
  })

  it('takes a conditional branch as its own unit: a partner in the other branch does not pair', () => {
    // Over-counts rather than under-counts: only one branch renders, so a class is paired only by a
    // partner that is present with it — its own branch, or outside the conditional in the same unit.
    expect(dark("<p className={on ? 'bg-red-100 dark:bg-red-900' : 'bg-white'}>a</p>")).toBe(1)
    expect(dark("cn(on ? 'bg-red-100 dark:bg-red-900' : 'bg-white')")).toBe(1)
    expect(dark("cn(on ? 'bg-red-100' : 'bg-white', 'dark:bg-red-900')")).toBe(0)
    expect(dark("const c = on ? 'bg-red-100 dark:bg-red-900' : 'bg-white'", 'x.ts')).toBe(1)
  })

  it('takes the values of one object literal as alternatives, and its keys as always present', () => {
    expect(dark("cn({ red: 'bg-red-100 dark:bg-red-900', plain: 'bg-white' }[tone])")).toBe(1)
    expect(dark("cn({ 'bg-red-100': on, 'dark:bg-red-900': on })")).toBe(0)
  })

  it('does not merge a string in a callback body into the call around the callback', () => {
    expect(dark("foo('dark:bg-stone-900', () => 'bg-white')", 'x.ts')).toBe(1)
  })

  // Fix round 1, I1: the object a property value belongs to is its own alternative, so nested maps do
  // not share one key.
  it('keeps nested object maps apart: a partner in another value of the inner map does not pair', () => {
    expect(dark("f({ outer: { a: 'bg-red-100', b: 'dark:bg-red-900' } })", 'x.ts')).toBe(1)
    expect(
      dark(
        "cva('x', { variants: { tone: { red: 'bg-red-100 text-red-800', blue: 'bg-blue-100 dark:bg-red-900 dark:text-red-200' } } })",
        'x.ts'
      )
    ).toBe(3)
    expect(dark("f({ outer: { a: 'bg-red-100 dark:bg-red-900' } })", 'x.ts')).toBe(0)
  })

  // Fix round 1, I2: a partner pairs only when it is present whenever the light class is.
  it('does not pair a light class with a partner that sits behind a conditional or &&', () => {
    expect(dark("cn('bg-red-100', on ? 'dark:bg-red-900' : '')")).toBe(1)
    expect(dark("cn('bg-white', on && 'dark:bg-gray-900')")).toBe(1)
    expect(dark("cn('bg-white', on || 'dark:bg-gray-900')")).toBe(1)
    expect(dark("cn('bg-white', on ?? 'dark:bg-gray-900')")).toBe(1)
    expect(dark("const c = `bg-white ${on ? 'dark:bg-gray-900' : ''}`", 'x.ts')).toBe(1)
    // A partner in another object's value is an alternative too.
    expect(dark("f({ a: 'bg-red-100' }, { a: 'dark:bg-red-900' })", 'x.ts')).toBe(1)
    // A light class behind && is still paired by a partner that is always present.
    expect(dark("cn(on && 'bg-red-100', 'dark:bg-red-900')")).toBe(0)
    expect(dark("cn(on && 'bg-red-100 dark:bg-red-900')")).toBe(0)
  })

  // Fix round 1, I3: the partner's variants, less dark, must be a subset of the light class's.
  it('does not pair with a dark: partner that carries a variant the light class lacks', () => {
    expect(dark('<p className="bg-red-100 dark:hover:bg-red-900">a</p>')).toBe(1)
    expect(dark('<p className="text-gray-900 dark:placeholder:text-gray-400">a</p>')).toBe(1)
    expect(dark('<p className="text-gray-900 dark:[&>svg]:text-gray-400">a</p>')).toBe(1)
    expect(dark('<p className="bg-red-100 md:dark:bg-red-900">a</p>')).toBe(1)
    expect(dark('<p className="md:hover:bg-red-100 md:dark:bg-red-900">a</p>')).toBe(0)
  })

  // Fix round 1, I4: white and black pair only with a dark: colour, not a size, layout or style class.
  it('does not pair white or black with a non-colour dark: class of the same prefix', () => {
    for (const partner of [
      'text-white dark:text-sm',
      'text-white dark:text-center',
      'text-white dark:text-2xl',
      'text-white dark:text-[13px]',
      'text-white dark:text-wrap',
      'text-white dark:text-ellipsis',
      'border-white dark:border-2',
      'border-white dark:border-dashed',
      'border-white dark:border-none',
      'border-white dark:border-x-2',
      'border-white dark:border-t',
      'ring-black dark:ring-0',
      'ring-black dark:ring-offset-2',
      'bg-white dark:bg-cover',
      'bg-white dark:bg-gradient-to-r',
      'bg-white dark:bg-blend-multiply',
    ])
      expect(dark(`<p className="${partner}">a</p>`), partner).toBe(1)
    expect(dark('<p className="bg-white dark:bg-card">a</p>')).toBe(0)
    expect(dark('<p className="text-white dark:text-foreground">a</p>')).toBe(0)
    expect(dark('<p className="bg-white dark:bg-stone-900">a</p>')).toBe(0)
    expect(dark('<p className="border-black dark:border-border">a</p>')).toBe(0)
  })

  it('pairs a v4 parenthesised dark value by the family it names', () => {
    expect(dark('<p className="bg-red-100 dark:bg-(--color-red-900)">a</p>')).toBe(0)
    expect(dark('<p className="bg-red-100 dark:bg-(--color-sky-900)">a</p>')).toBe(1)
  })

  it('never counts a class built from a dynamic family or shade', () => {
    expect(dark('const c = `bg-${tone}-100 text-red-${shade}`', 'x.ts')).toBe(0)
  })

  it('takes the items of an array inside a call as all present', () => {
    expect(dark("new Map([['ok', 'bg-white'], ['dark', 'dark:bg-gray-900']])", 'x.ts')).toBe(0)
  })

  it('counts each light class once, even when its unit holds several literals', () => {
    expect(dark("cn('bg-red-100', 'text-red-700', 'bg-red-100')")).toBe(3)
  })
})

describe('countHits rawSpinner', () => {
  const spin = (source: string, path = 'x.tsx') => countHits('rawSpinner', source, path)

  it('counts each animate-spin and spinner-lodge', () => {
    expect(
      spin(
        '<>\n<Loader2 className="h-4 w-4 animate-spin" />\n<div className="spinner-lodge h-4 w-4" />\n</>'
      )
    ).toBe(2)
  })

  it('ignores comments', () => {
    expect(spin('// animate-spin\nconst a = 1', 'x.ts')).toBe(0)
  })

  it('counts a conditional spin', () => {
    expect(spin("const c = `h-3 w-3 ${busy ? 'animate-spin' : ''}`", 'x.ts')).toBe(1)
  })

  it('names the kit replacement', () => {
    expect(KIT_REPLACEMENT.rawSpinner).toContain('Spinner')
    const problems = compare(empty(), { ...empty(), rawSpinner: { 'a.tsx': 1 } })
    expect(problems).toEqual([expect.stringContaining('Spinner')])
  })

  it("does not count the kit's own spinner pieces", () => {
    expect(exemptHits('rawSpinner', 'kit/States.tsx', 1)).toBe(0)
    expect(exemptHits('rawSpinner', 'kit/stateStyles.ts', 7)).toBe(0)
  })
})

describe('compare', () => {
  it('is clean when the counts match the baseline', () => {
    const base = { ...empty(), nativeSelect: { 'a.tsx': 2 } }
    expect(compare(base, { ...empty(), nativeSelect: { 'a.tsx': 2 } })).toEqual([])
  })

  it('names the file and the fix when a count rises or a file is new', () => {
    const base = { ...empty(), rawTable: { 'a.tsx': 1 } }
    const problems = compare(base, { ...empty(), rawTable: { 'a.tsx': 2, 'b.tsx': 1 } })
    expect(problems).toHaveLength(2)
    expect(problems[0]).toContain('rawTable a.tsx: 2 found, baseline allows 1')
    expect(problems[1]).toContain('rawTable b.tsx: 1 found, baseline allows 0')
    expect(problems.every((p) => p.includes('kit-ratchet-baseline.json'))).toBe(true)
  })

  it('asks for the baseline to come down when a count falls, and for a file at zero to leave it', () => {
    const base = { ...empty(), csvBypass: { 'a.tsx': 1, 'gone.tsx': 1 }, rawTable: { 'b.tsx': 3 } }
    const problems = compare(base, { ...empty(), rawTable: { 'b.tsx': 1 } })
    expect(problems).toEqual([
      expect.stringContaining(
        'rawTable b.tsx: baseline says 3, now 1 — lower it to 1 in kit-ratchet-baseline.json'
      ),
      expect.stringContaining(
        'csvBypass a.tsx: baseline says 1, now 0 — remove a.tsx from kit-ratchet-baseline.json'
      ),
      expect.stringContaining(
        'csvBypass gone.tsx: baseline says 1, now 0 — remove gone.tsx from kit-ratchet-baseline.json'
      ),
    ])
    expect(problems.some((p) => p.includes('lower it to 0'))).toBe(false)
  })

  it('treats a measure the baseline lacks as empty, so a new measure lists its files', () => {
    const older: Partial<Baseline> = { nativeSelect: {}, listboxImport: {}, rawTable: {} }
    const problems = compare(older, { ...empty(), csvBypass: { 'a.tsx': 1 } })
    expect(problems).toEqual([
      expect.stringContaining('csvBypass a.tsx: 1 found, baseline allows 0'),
    ])
  })
})

const entry = (family: string, status: 'final' | 'provisional') => ({ family, status }) as never

describe('countProvisional', () => {
  it('counts provisional entries per registry file and family, and leaves out final ones and zeros', () => {
    expect(
      countProvisional({
        'kit/registry/tiles.tsx': {
          entries: [
            entry('tile', 'provisional'),
            entry('tile', 'provisional'),
            entry('hero', 'final'),
            entry('card', 'provisional'),
          ],
        },
        'kit/registry/seed.tsx': { entries: [entry('chip', 'final')] },
      })
    ).toEqual({ 'kit/registry/tiles.tsx#card': 1, 'kit/registry/tiles.tsx#tile': 2 })
  })
})

describe('exemptHits', () => {
  it("does not count a replacement primitive's own raw part", () => {
    expect(exemptHits('rawTable', 'kit/DataTable.tsx', 2)).toBe(0)
  })

  it('counts what a kit file holds beyond its exemption', () => {
    expect(exemptHits('darkUnpaired', 'kit/HeroBar.tsx', 21)).toBe(2)
  })

  it('counts everything in a file with no exemption', () => {
    expect(exemptHits('nativeSelect', 'kit/Tile.tsx', 1)).toBe(1)
    expect(exemptHits('rawTable', 'components/A.tsx', 3)).toBe(3)
  })
})

describe('compare (provisional)', () => {
  it('asks for a rewrite, not the kit, when a provisional count differs', () => {
    const problems = compare(
      { ...empty(), provisional: { 'kit/registry/tiles.tsx#tile': 1 } },
      { ...empty(), provisional: { 'kit/registry/tiles.tsx#tile': 2 } }
    )
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('provisional kit/registry/tiles.tsx#tile')
    expect(problems[0]).toContain('KIT_RATCHET_WRITE=1')
  })
})

describe('countHits (plan 13: details, kbd, dl)', () => {
  it('nativeDetails counts each <details, not one in a comment', () => {
    expect(
      countHits('nativeDetails', '<details open className="x">a</details>\n// <details>', 'a.tsx')
    ).toBe(1)
  })

  it('rawKbd counts each <kbd', () => {
    expect(
      countHits('rawKbd', '<p><kbd>/</kbd> or <kbd className="x">Esc</kbd></p>', 'a.tsx')
    ).toBe(2)
  })

  it('rawDl counts <dl but not <dd or <dt', () => {
    expect(countHits('rawDl', '<dl><dt>a</dt><dd>b</dd></dl>', 'a.tsx')).toBe(1)
    expect(countHits('rawDl', '<dlx />', 'a.tsx')).toBe(0)
  })

  it('a <dl> named in a JSX comment is not counted', () => {
    expect(countHits('rawDl', '<div>{/* not a <dl> */}</div>', 'a.tsx')).toBe(0)
  })

  it('counts the three only in .tsx files', () => {
    expect(countHits('nativeDetails', "const html = '<details>'", 'a.ts')).toBe(0)
    expect(countHits('rawKbd', "const html = '<kbd>'", 'a.ts')).toBe(0)
    expect(countHits('rawDl', "const html = '<dl>'", 'a.ts')).toBe(0)
  })

  it('the replacement files are exempt', () => {
    expect(exemptHits('nativeDetails', 'kit/Disclosure.tsx', 3)).toBe(0)
    expect(exemptHits('rawKbd', 'kit/Keycap.tsx', 1)).toBe(0)
    expect(exemptHits('rawDl', 'kit/KeyValue.tsx', 1)).toBe(0)
  })
})

describe('chartColor', () => {
  it('counts a quoted hsl() in a recharts file', () => {
    expect(
      countHits(
        'chartColor',
        "import { Line } from 'recharts'\nconst c = 'hsl(160, 100%, 35%)'",
        'a.tsx'
      )
    ).toBe(1)
  })

  it('counts hex and var() inks', () => {
    const source = [
      "import { Line, CartesianGrid } from 'recharts'",
      'const a = <Line stroke="#00b36b" />',
      "const b = 'hsl(var(--border))'",
    ].join('\n')
    expect(countHits('chartColor', source, 'a.tsx')).toBe(2)
  })

  it('counts rgb(), rgba() and a template literal', () => {
    const source = [
      "import { Area } from 'recharts'",
      "const a = 'rgb(0, 0, 0)'",
      "const b = 'rgba(0, 0, 0, 0.5)'",
      'const c = `hsl(${hue}, 60%, 50%)`',
    ].join('\n')
    expect(countHits('chartColor', source, 'a.tsx')).toBe(3)
  })

  it('counts a literal in a file that draws with kit/charts', () => {
    expect(
      countHits(
        'chartColor',
        "import { CHART_HUE } from '../../kit/charts/chartLook'\nconst c = 'hsl(0, 70%, 50%)'",
        'a.ts'
      )
    ).toBe(1)
  })

  it('ignores files that import neither recharts nor kit/charts', () => {
    expect(
      countHits('chartColor', "import { x } from './y'\nconst c = 'hsl(0, 70%, 50%)'", 'a.ts')
    ).toBe(0)
  })

  it('ignores comments and unquoted text such as PR #105', () => {
    const source = [
      "import { Line } from 'recharts'",
      "// the old stroke was 'hsl(160, 100%, 35%)'",
      "/* and '#00b36b' before that */",
      'const el = <p>See PR #105</p>',
    ].join('\n')
    expect(countHits('chartColor', source, 'a.tsx')).toBe(0)
  })

  it('does not count a chart constant read by name', () => {
    const source = [
      "import { Line } from 'recharts'",
      "import { CHART_HUE } from '../../kit/charts/chartLook'",
      'const el = <Line stroke={CHART_HUE.green} />',
    ].join('\n')
    expect(countHits('chartColor', source, 'a.tsx')).toBe(0)
  })

  it('names chartLook as the replacement', () => {
    expect(KIT_REPLACEMENT.chartColor).toBe(
      'a kit chart colour (kit/charts/chartLook.ts: CHART_HUE, CHART_INK, the palettes)'
    )
  })
})

describe('countHits (plan 10: nav links and page bands)', () => {
  it('counts each nav-link-lodge class, not one named in a comment', () => {
    const source = [
      "const a = <Link className={`nav-link-lodge ${on ? 'active' : ''}`} />",
      'const b = <a className="nav-link-lodge" />',
      '// the old nav-link-lodge row',
      '{/* nav-link-lodge */}',
      'const c = <a className="nav-link-lodged" />',
    ].join('\n')
    expect(countHits('rawNavLink', source, 'a.tsx')).toBe(2)
    expect(countHits('rawNavLink', "export const NAV = 'nav-link-lodge'", 'a.ts')).toBe(1)
  })

  it('counts a forest page band (rounded-xl or flex form), not a drawer head (bg-gradient-to-r px-6 form) or a via- gradient', () => {
    const bands = [
      '<div className="from-forest-700 to-forest-800 rounded-xl bg-gradient-to-r px-4 py-4" />',
      '<div className="from-forest-700 to-forest-800 flex flex-wrap items-center gap-3 rounded-xl" />',
      "const FRAME = 'from-forest-700 to-forest-800 rounded-xl bg-gradient-to-r px-6 py-5'",
    ].join('\n')
    expect(countHits('rawPageBand', bands, 'a.tsx')).toBe(3)
    const notBands = [
      '<div className="from-forest-700 to-forest-800 bg-gradient-to-r px-6 py-5 pr-14" />',
      '<div className="from-forest-700 via-forest-800 to-forest-900 bg-gradient-to-br p-4" />',
      '// from-forest-700 to-forest-800 rounded-xl, named in a comment',
    ].join('\n')
    expect(countHits('rawPageBand', notBands, 'a.tsx')).toBe(0)
  })

  it('exempts the kit replacement files from rawNavLink and rawPageBand', () => {
    expect(exemptHits('rawNavLink', 'kit/AppNav.tsx', 1)).toBe(0)
    expect(exemptHits('rawPageBand', 'kit/PageBand.tsx', 4)).toBe(0)
    expect(exemptHits('rawPageBand', 'components/SessionList.tsx', 1)).toBe(1)
  })
})

describe('countHits rawCard (plan 02b: card surfaces)', () => {
  it('counts card-lodge class tokens outside comments', () => {
    const source = [
      '<div className="card-lodge p-4" />',
      "const PANEL = 'card-lodge overflow-hidden'",
      '// a card-lodge named in a comment',
      '{/* card-lodge */}',
      '<div className="card-lodged" />',
    ].join('\n')
    expect(countHits('rawCard', source, 'a.tsx')).toBe(2)
    expect(countHits('rawCard', "export const BOX = 'card-lodge p-3'", 'a.ts')).toBe(1)
  })

  it('names the kit replacement', () => {
    expect(KIT_REPLACEMENT.rawCard).toContain('Card (kit/CardSurface.tsx)')
    const problems = compare(empty(), { ...empty(), rawCard: { 'a.tsx': 1 } })
    expect(problems).toEqual([expect.stringContaining('Card (kit/CardSurface.tsx)')])
  })

  it('exempts the kit pieces that draw a captured card look, not a raw popover panel', () => {
    expect(exemptHits('rawCard', 'kit/CardSurface.tsx', 1)).toBe(0)
    expect(exemptHits('rawCard', 'kit/Tiles.tsx', 4)).toBe(0)
    expect(exemptHits('rawCard', 'kit/ChartFrame.tsx', 2)).toBe(0)
    expect(exemptHits('rawCard', 'kit/States.tsx', 2)).toBe(0)
    expect(exemptHits('rawCard', 'kit/stateStyles.ts', 4)).toBe(0)
    expect(exemptHits('rawCard', 'kit/FloatingQueueBadge.tsx', 1)).toBe(1)
    expect(exemptHits('rawCard', 'kit/SessionHead.tsx', 1)).toBe(1)
  })
})

describe('countHits (plan 08: native confirms and direct toast imports)', () => {
  it('windowConfirm counts window.confirm and globalThis.confirm calls', () => {
    const source = [
      "if (window.confirm('Delete Emma Johnson?')) remove()",
      "const ok = globalThis.confirm('Merge Liam Garcia?')",
      "window?.confirm('Again?')",
    ].join('\n')
    expect(countHits('windowConfirm', source, 'a.tsx')).toBe(3)
    expect(countHits('windowConfirm', "if (window.confirm('x')) go()", 'a.ts')).toBe(1)
  })

  it('windowConfirm counts a bare confirm( when nothing in the file binds confirm', () => {
    const source =
      "export function drop() {\n  if (!confirm('Remove Olivia Chen?')) return\n  go()\n}"
    expect(countHits('windowConfirm', source, 'a.tsx')).toBe(1)
    expect(countHits('windowConfirm', "confirm('a')\nconfirm('b')", 'a.ts')).toBe(2)
  })

  it('windowConfirm skips a bare confirm( when the file declares const confirm, function confirm, a confirm parameter or destructures confirm', () => {
    const declared = [
      // BulkPlaceDialog: a local async confirm
      'const confirm = async () => { await save() }\nconst go = () => void confirm()',
      'function confirm() { return save() }\nconfirm()',
      'export function Row({ onDone }: P) { const run = (confirm: () => void) => confirm(); return run(onDone) }',
      // CabinWeekendsQueue: confirm comes out of a hook
      'const { data, confirm, isConfirming } = useSessionAttributionQueue()\nconfirm(item, sessionCmId)',
    ]
    for (const source of declared) expect(countHits('windowConfirm', source, 'a.tsx')).toBe(0)
    // A bound confirm does not hide the browser's own box called through window.
    expect(
      countHits('windowConfirm', "const confirm = () => 1\nwindow.confirm('x')\nconfirm()", 'a.ts')
    ).toBe(1)
    // A destructured key renamed away does not bind confirm.
    expect(
      countHits('windowConfirm', "const { confirm: ok } = useQueue()\nconfirm('x')", 'a.ts')
    ).toBe(1)
  })

  it('windowConfirm ignores confirm in comments and strings', () => {
    const source = [
      "// if (window.confirm('x')) go()",
      "/* confirm('y') */",
      'const help = "window.confirm(\'z\') is the old way"',
      "const tpl = `confirm('w')`",
      'const word = confirm',
    ].join('\n')
    expect(countHits('windowConfirm', source, 'a.tsx')).toBe(0)
  })

  it('toastImport counts one per file importing react-hot-toast, default or named', () => {
    expect(countHits('toastImport', "import toast from 'react-hot-toast'", 'a.tsx')).toBe(1)
    expect(countHits('toastImport', 'import { toast } from "react-hot-toast"', 'a.ts')).toBe(1)
    expect(
      countHits(
        'toastImport',
        "import toast from 'react-hot-toast'\nimport { Toaster } from 'react-hot-toast'",
        'a.tsx'
      )
    ).toBe(1)
    expect(
      countHits('toastImport', "export { default, toast } from 'react-hot-toast'", 'a.ts')
    ).toBe(1)
    expect(countHits('toastImport', "// import toast from 'react-hot-toast'", 'a.ts')).toBe(0)
  })

  it('toastImport ignores kit/toast imports', () => {
    expect(countHits('toastImport', "import toast from '../../kit/toast'", 'a.tsx')).toBe(0)
    expect(countHits('toastImport', "import { toast } from '../kit/toast'", 'a.ts')).toBe(0)
  })

  it('the kit replacement files are exempt for both measures', () => {
    expect(exemptHits('windowConfirm', 'kit/confirm.ts', 1)).toBe(0)
    expect(exemptHits('toastImport', 'kit/toast.ts', 1)).toBe(0)
    expect(exemptHits('toastImport', 'kit/Toaster.tsx', 1)).toBe(0)
    expect(exemptHits('toastImport', 'test/test-utils.tsx', 1)).toBe(1)
  })

  it('names the kit replacements', () => {
    expect(KIT_REPLACEMENT.windowConfirm).toBe('askConfirm (kit/confirm.ts)')
    expect(KIT_REPLACEMENT.toastImport).toBe(
      'toast (kit/toast.ts) and KitToaster (kit/Toaster.tsx)'
    )
  })
})

describe('countHits nativeCheck', () => {
  it('counts each native checkbox and radio input', () => {
    expect(
      countHits('nativeCheck', '<input type="checkbox" /><input type="radio" />', 'a.tsx')
    ).toBe(2)
    expect(countHits('nativeCheck', "<input type='checkbox' />", 'a.tsx')).toBe(1)
    expect(countHits('nativeCheck', "<input type={'radio'} />", 'a.tsx')).toBe(1)
    expect(countHits('nativeCheck', '<input type={ "checkbox" } />', 'a.tsx')).toBe(1)
  })

  it('does not count a type named in a comment or a .ts file', () => {
    expect(
      countHits('nativeCheck', 'const x = <div>{/* <input type="checkbox"> */}</div>', 'a.tsx')
    ).toBe(0)
    expect(countHits('nativeCheck', 'const s = \'type="checkbox"\'', 'a.ts')).toBe(0)
  })

  it('does not count the kit Checkbox call', () => {
    expect(countHits('nativeCheck', '<Checkbox look="rounded" />', 'a.tsx')).toBe(0)
    expect(countHits('nativeCheck', '<Radio look="accent" />', 'a.tsx')).toBe(0)
  })

  it("does not count the kit checkbox pieces' own native boxes", () => {
    expect(exemptHits('nativeCheck', 'kit/Checkbox.tsx', 2)).toBe(0)
    expect(exemptHits('nativeCheck', 'kit/Tick.tsx', 1)).toBe(0)
    expect(exemptHits('nativeCheck', 'kit/DataTable.tsx', 2)).toBe(0)
    expect(exemptHits('nativeCheck', 'kit/EditorLayout.tsx', 1)).toBe(0)
    expect(exemptHits('nativeCheck', 'components/A.tsx', 1)).toBe(1)
  })

  it('keeps DataTable exempt for its tables too', () => {
    expect(exemptHits('rawTable', 'kit/DataTable.tsx', 2)).toBe(0)
  })

  it('names the kit replacement', () => {
    expect(KIT_REPLACEMENT.nativeCheck).toBe(
      'Checkbox / Radio (kit/Checkbox.tsx), ColorSwatchRadio, TickCheck or Toggle'
    )
  })

  it('is a source measure', () => {
    expect(SOURCE_MEASURES).toContain('nativeCheck')
    expect(MEASURES.at(-1)).toBe('provisional')
  })
})

describe('countHits globalButtonClass and rawSup (kit capture 12a)', () => {
  it('globalButtonClass counts each btn-* class in code', () => {
    expect(countHits('globalButtonClass', '<button className="btn-primary px-4">', 'a.tsx')).toBe(1)
    expect(
      countHits(
        'globalButtonClass',
        "const a = 'btn-secondary'\nconst b = `btn-ghost p-2 ${c}`\nconst d = 'btn-accent'",
        'a.ts'
      )
    ).toBe(3)
  })

  it('globalButtonClass ignores comments and nav-btn-icon-only', () => {
    expect(
      countHits(
        'globalButtonClass',
        '// btn-primary\n/* btn-ghost */\n<button className="nav-btn-icon-only px-4 py-2">',
        'a.tsx'
      )
    ).toBe(0)
  })

  it('rawSup counts <sup> in tsx only', () => {
    expect(countHits('rawSup', '<sup className="x">1</sup>', 'a.tsx')).toBe(1)
    expect(countHits('rawSup', '<sup>2</sup>\n<sup\n  title="y">3</sup>', 'a.tsx')).toBe(2)
    expect(countHits('rawSup', '<sup className="x">1</sup>', 'a.ts')).toBe(0)
    expect(countHits('rawSup', '<super />', 'a.tsx')).toBe(0)
  })

  it('csvBypass counts a file whose CsvButton has a captured look', () => {
    const source =
      "import { downloadCsv } from '../utils/csvExport'\n" +
      "import { CsvButton } from '../kit/CsvButton'\n" +
      '<CsvButton\n  look="ghostIcon"\n  onDownload={() => downloadCsv(content, name)}\n/>'
    expect(countHits('csvBypass', source, 'a.tsx')).toBe(1)
  })

  it('csvBypass still trusts a plain CsvButton', () => {
    const source =
      "import { downloadCsv } from '../utils/csvExport'\n" +
      '<CsvButton onDownload={() => downloadCsv(content, name)} />'
    expect(countHits('csvBypass', source, 'a.tsx')).toBe(0)
    expect(
      countHits('csvBypass', source.replace('<CsvButton ', '<CsvButton look="kit" '), 'a.tsx')
    ).toBe(0)
    // A plain kit button beside a captured one: the file uses the kit.
    expect(
      countHits('csvBypass', `${source}\n<CsvButton look="mutedPill" onDownload={x} />`, 'a.tsx')
    ).toBe(0)
  })

  it("exempts only DefRef's own kit mark", () => {
    expect(exemptHits('rawSup', 'kit/DefinitionNotes.tsx', 2)).toBe(1)
    expect(exemptHits('globalButtonClass', 'kit/buttonLooks.ts', 3)).toBe(3)
  })

  it('names the kit replacements', () => {
    // Never a captured BUTTON_LOOK key: those are provisional, and new code uses the final parts.
    expect(KIT_REPLACEMENT.globalButtonClass).toBe(
      'KIT_BTN / KIT_BTN2 / KIT_BTN_SM / KIT_ROW_BTN (kit/tokens.ts)'
    )
    expect(KIT_REPLACEMENT.rawSup).toBe('DefRef (kit/DefinitionNotes.tsx)')
  })

  it('is a source measure', () => {
    expect(SOURCE_MEASURES).toContain('rawSup')
    expect(MEASURES.at(-1)).toBe('provisional')
  })
})

describe('countHits rawDateFormat (kit capture 12c)', () => {
  it('rawDateFormat counts toLocaleDateString, toLocaleTimeString, Intl.DateTimeFormat and formatDistanceToNow calls', () => {
    const source =
      "const a = at.toLocaleDateString('en-US', { month: 'short' })\n" +
      "const b = at.toLocaleTimeString('en-US')\n" +
      "const c = new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(at)\n" +
      'const d = formatDistanceToNow(at, { addSuffix: true })'
    expect(countHits('rawDateFormat', source, 'a.ts')).toBe(4)
  })

  it('rawDateFormat counts a date-fns format import once', () => {
    expect(
      countHits(
        'rawDateFormat',
        "import { format, isBefore } from 'date-fns'\nformat(a, 'MMM d')\nformat(b, 'MMM d')",
        'a.ts'
      )
    ).toBe(1)
    expect(countHits('rawDateFormat', "import { isBefore } from 'date-fns'", 'a.ts')).toBe(0)
    expect(
      countHits('rawDateFormat', "import { formatDistanceToNow } from 'date-fns'", 'a.ts')
    ).toBe(0)
  })

  it('rawDateFormat ignores numeric toLocaleString', () => {
    expect(countHits('rawDateFormat', "const n = total.toLocaleString('en-US')", 'a.ts')).toBe(0)
  })

  it('rawDateFormat ignores comments and the Intl options type', () => {
    expect(
      countHits(
        'rawDateFormat',
        '// at.toLocaleDateString()\nconst o: Intl.DateTimeFormatOptions = {}',
        'a.ts'
      )
    ).toBe(0)
  })

  it('kit/dates.ts is exempt', () => {
    expect(exemptHits('rawDateFormat', 'kit/dates.ts', 2)).toBe(0)
    // the captured looks are provisional and stay counted
    expect(exemptHits('rawDateFormat', 'kit/dateFormats.ts', 6)).toBe(6)
  })

  it('names the kit replacement', () => {
    expect(KIT_REPLACEMENT.rawDateFormat).toBe(
      'kit/dates.ts (formatShortDate, formatLongDate, formatCampDateTime, formatCampTime, campToday) or a captured formatDateLook key (kit/dateFormats.ts)'
    )
  })

  it('is a source measure', () => {
    expect(SOURCE_MEASURES).toContain('rawDateFormat')
    expect(MEASURES.at(-1)).toBe('provisional')
  })
})

describe('countHits handStyledButton', () => {
  const count = (source: string, path = 'a.tsx') => countHits('handStyledButton', source, path)

  it('counts a button, link or nav link that paints itself', () => {
    expect(count('<button className="rounded bg-blue-500 px-2">x</button>')).toBe(1)
    expect(count('<Link className="text-primary" to="/x">x</Link>')).toBe(1)
    expect(count('<a className="hover:underline" href="/x">x</a>')).toBe(1)
    expect(
      count("<NavLink className={({ isActive }) => (isActive ? 'border-b-2' : '')} to='/x' />")
    ).toBe(1)
  })

  it('counts a tag once, however many painted strings it holds', () => {
    expect(
      count("<button className={cn('rounded', on ? 'bg-primary' : 'bg-card', 'font-medium')} />")
    ).toBe(1)
  })

  it('allows a kit look with a placement tail', () => {
    expect(count('<button className={KIT_BTN} />')).toBe(0)
    expect(count('<button className={`${KIT_BTN} ml-2 w-full`} />')).toBe(0)
    expect(count("<button className={cn(BUTTON_LOOK.plain, 'absolute top-2')} />")).toBe(0)
  })

  it('allows a bare hit target: layout, padding, alignment and resets', () => {
    expect(count('<button className="flex w-full items-center gap-2 px-3 text-left" />')).toBe(0)
    expect(count('<button className="border-0 bg-transparent text-inherit" />')).toBe(0)
    expect(count('<button onClick={go} />')).toBe(0)
  })

  it('counts paint added on top of a kit look', () => {
    expect(count('<button className={`${KIT_BTN} bg-red-600`} />')).toBe(1)
  })

  it("follows a class held in the file's own const, map or function", () => {
    expect(count("const FACE = 'rounded bg-card'\nconst a = <button className={FACE} />")).toBe(1)
    expect(
      count("const T = { on: 'bg-primary', off: '' }\nconst a = <button className={T[k]} />")
    ).toBe(1)
    expect(
      count(
        "function tab(on: boolean) { return on ? 'border-b-2' : '' }\nconst a = <button className={tab(on)} />"
      )
    ).toBe(1)
    expect(count('const a = b\nconst b = a\nconst c = <button className={a} />')).toBe(0)
  })

  it("does not take an attribute or property name for one of the file's names", () => {
    expect(
      count("const className = 'bg-card'\nconst a = <button className={BUTTON_LOOK.plain} />")
    ).toBe(0)
    expect(
      count("const plain = 'bg-card'\nconst a = <button className={BUTTON_LOOK.plain} />")
    ).toBe(0)
    expect(
      count("const on = 'bg-card'\nconst a = <button className={pick({ on: KIT_BTN })} />")
    ).toBe(0)
  })

  it('reads no other tag, no other attribute, no comment and no .ts file', () => {
    expect(count('<div className="rounded bg-card" />')).toBe(0)
    expect(count('<button title="bg-red-500" />')).toBe(0)
    expect(count('{/* <button className="bg-red-500" /> */}')).toBe(0)
    expect(count("const a = 'bg-red-500'", 'a.ts')).toBe(0)
  })

  it("leaves the kit's own files to the registry", () => {
    expect(count('<button className="bg-red-500" />', 'kit/Chip.tsx')).toBe(0)
  })
})

describe('countHits handStyledBox', () => {
  const count = (source: string, path = 'a.tsx') => countHits('handStyledBox', source, path)

  it('counts a class unit that rounds, pads and paints a box', () => {
    expect(count('<div className="rounded-lg border p-4" />')).toBe(1)
    expect(count('<span className="bg-muted rounded-full px-2 text-xs" />')).toBe(1)
    expect(count("<div className={cn('rounded-lg p-4', on && 'shadow-sm')} />")).toBe(1)
    expect(count('<div className={`rounded ${a} bg-card ${b} py-1`} />')).toBe(1)
  })

  it('needs all three', () => {
    expect(count('<div className="rounded-lg border" />')).toBe(0)
    expect(count('<div className="border-b p-4" />')).toBe(0)
    expect(count('<div className="rounded-lg p-4" />')).toBe(0)
    expect(count('<div className="rounded-none border-0 p-0" />')).toBe(0)
  })

  it('counts each class constant and map value, in .ts files too', () => {
    expect(count("export const TILE = 'rounded border p-2'", 'a.ts')).toBe(1)
    expect(
      count("const M = { a: 'rounded bg-card p-2', b: 'rounded border px-1', c: 'p-2' }", 'a.ts')
    ).toBe(2)
  })

  it('leaves a button or link to handStyledButton, and the kit to the registry', () => {
    expect(count('<button className="rounded border p-2" />')).toBe(0)
    expect(count("<button className={cn('rounded border p-2')} />")).toBe(0)
    expect(count('<Link to="/"><b className="rounded border p-2" /></Link>')).toBe(1)
    expect(count('<div className="rounded border p-2" />', 'kit/Tiles.tsx')).toBe(0)
  })

  it('ignores comments and prose', () => {
    expect(count('// "rounded border p-2"\nconst a = 1')).toBe(0)
    expect(count('<p>rounded border p-2</p>')).toBe(0)
  })
})

describe('hand-styled measures, review of #3638', () => {
  const button = (source: string) => countHits('handStyledButton', source, 'components/a.tsx')
  const box = (source: string) => countHits('handStyledBox', source, 'components/a.tsx')

  it("counts a class imported from a module file, never the kit's or the joiner", () => {
    expect(
      button("import { FOO } from './styles'\nconst a = <a className={`${FOO} ml-2`} />")
    ).toBe(1)
    expect(
      button(
        "import { cn } from '../utils/cn'\nimport { KIT_LINK } from '../kit/tokens'\nconst a = <a className={cn(KIT_LINK, 'ml-2')} />"
      )
    ).toBe(0)
  })

  it('counts a look once, inline or pulled into a const', () => {
    const source = "const F = 'rounded border p-2'\nconst a = <button className={F} />"
    expect(button(source)).toBe(1)
    expect(box(source)).toBe(0)
    expect(box("const F = 'rounded border p-2'\nconst a = <div className={F} />")).toBe(1)
  })

  it('reads what a condition picks, not the condition', () => {
    expect(button("<button className={k === 'border' ? KIT_BTN : KIT_BTN2} />")).toBe(0)
    expect(button("<button className={cn(KIT_BTN, k === 'italic' && 'ml-2')} />")).toBe(0)
    expect(
      button(
        "const on = rows.some((r) => r.s === 'italic')\nconst a = <button className={on ? KIT_BTN : KIT_BTN2} />"
      )
    ).toBe(0)
    expect(button("<button className={on ? KIT_BTN : 'bg-card'} />")).toBe(1)
    expect(button("<button className={cn(KIT_BTN, on && 'bg-card')} />")).toBe(1)
  })

  it('resolves a name in its own scope', () => {
    const b = "function B() { const cls = 'bg-card'; return <div className={cls} /> }"
    expect(
      button(`function A() { const cls = KIT_BTN; return <button className={cls} /> }\n${b}`)
    ).toBe(0)
    expect(
      button("const cls = 'bg-card'\nfunction A({ cls }) { return <button className={cls} /> }")
    ).toBe(0)
  })

  it('follows mapped arrays, destructuring and default props, by property', () => {
    const T = "const T = [{ c: 'bg-red-500', plain: 'ml-2' }]\n"
    expect(button(`${T}const a = T.map((t) => <button className={t.c} />)`)).toBe(1)
    expect(button(`${T}const a = T.map(({ c }) => <button className={c} />)`)).toBe(1)
    expect(button(`${T}const a = T.map((t) => <button className={t.plain} />)`)).toBe(0)
    expect(
      button("const S = { c: 'bg-red-500' }\nconst { c } = S\nconst a = <button className={c} />")
    ).toBe(1)
    expect(button("function B({ c = 'bg-red-500' }) { return <button className={c} /> }")).toBe(1)
  })

  it('joins the pieces of one class string', () => {
    expect(box("const F = 'rounded border ' + 'p-2'")).toBe(1)
    expect(box("const a = <div className={cn('rounded border', cn('p-2'))} />")).toBe(1)
    expect(box("const F = `rounded border ${cn(on && 'p-2')}`")).toBe(1)
    expect(box("const F = ['rounded border', 'p-2'].join(' ')")).toBe(1)
  })

  it('counts every look in a wrapped map', () => {
    const a = "'rounded border p-2'"
    const b = "'rounded bg-card p-2'"
    expect(box(`const M = Object.freeze({ a: ${a}, b: ${b} })`)).toBe(2)
    expect(box(`const M = new Map([['a', ${a}], ['b', ${b}]])`)).toBe(2)
  })

  it('counts a painted Headless UI trigger', () => {
    const tag = '<MenuButton className="bg-card" />'
    expect(button(`import { MenuButton } from '@headlessui/react'\nconst a = ${tag}`)).toBe(1)
    expect(button(`import { MenuButton } from '../kit/Menu'\nconst a = ${tag}`)).toBe(0)
  })

  it('knows every edge and every reset', () => {
    expect(button('<button className="outline-1" />')).toBe(1)
    expect(button('<button className="inset-ring-1" />')).toBe(1)
    expect(button('<button className="drop-shadow-md" />')).toBe(1)
    expect(button('<button className="focus:outline-none outline-hidden" />')).toBe(0)
    expect(box('<div className="rounded-t-none border-b-0 p-2" />')).toBe(0)
  })
})

describe('hand-styled measures, second review of #3638', () => {
  const button = (source: string) => countHits('handStyledButton', source, 'components/a.tsx')
  const box = (source: string) => countHits('handStyledBox', source, 'components/a.tsx')

  it('joins a filtered array', () => {
    expect(
      box("const a = <div className={['rounded border', on && 'p-2'].filter(Boolean).join(' ')} />")
    ).toBe(1)
    expect(box("const a = ['rounded border', 'p-2'].filter(Boolean)")).toBe(0)
  })

  it('follows a later assignment', () => {
    const use = 'const a = <button className={cls} />'
    expect(button(`let cls = 'ml-2'\nif (on) cls = 'bg-red-500'\n${use}`)).toBe(1)
    expect(button(`let cls = KIT_BTN\nif (on) cls += ' font-bold'\n${use}`)).toBe(1)
    expect(button(`let cls = KIT_BTN\nif (on) cls = KIT_BTN2\n${use}`)).toBe(0)
  })

  it('does not take what a kit function is told for a class', () => {
    const hook = "import { useSel } from '../hooks/useSel'\nconst { on, w } = useSel()\n"
    expect(button(`${hook}const a = <button className={tabClass(on)} />`)).toBe(0)
    expect(button(`${hook}const a = <button className={\`\${KIT_BTN} w-[\${w}px]\`} />`)).toBe(0)
    expect(button("<button className={look('underline')} />")).toBe(0)
    expect(button("<button className={menuItemClass('row', on ? 'bg-muted' : undefined)} />")).toBe(
      1
    )
  })

  it('counts a module style file however it is imported', () => {
    expect(button("import * as S from './styles'\nconst a = <a className={S.FACE} />")).toBe(1)
    expect(button("import FACE from './styles'\nconst a = <a className={FACE} />")).toBe(1)
    expect(button("import { FACE } from '@/components/x'\nconst a = <a className={FACE} />")).toBe(
      1
    )
    expect(button("import { FACE } from '@/kit/x'\nconst a = <a className={FACE} />")).toBe(0)
  })

  it('reads what a switch returns, not its labels', () => {
    const pick = (value: string) =>
      `function f(k) { switch (k) { case 'border': return ${value}; default: return KIT_BTN2 } }\nconst a = <button className={f(k)} />`
    expect(button(pick('KIT_BTN'))).toBe(0)
    expect(button(pick("'bg-card'"))).toBe(1)
  })

  it('still counts a box in a map that a button reads too', () => {
    const map = "const T = { tile: 'rounded border p-2', btn: 'ml-2' }\n"
    expect(box(`${map}const a = <><button className={T[k]} /><div className={T.tile} /></>`)).toBe(
      1
    )
  })

  it('knows a tag by its import', () => {
    const menu = '<Menu.Button className="bg-card" />'
    expect(button(`import { Menu } from '@headlessui/react'\nconst a = ${menu}`)).toBe(1)
    expect(
      button(
        "import { MenuButton as MB } from '@headlessui/react'\nconst a = <MB className='bg-card' />"
      )
    ).toBe(1)
    const link = '<Link className="text-primary" />'
    expect(button(`import { Link } from 'lucide-react'\nconst a = ${link}`)).toBe(0)
    expect(button(`import { Link } from 'react-router-dom'\nconst a = ${link}`)).toBe(1)
  })
})

describe('hand-styled measures, third review of #3638', () => {
  const button = (source: string) => countHits('handStyledButton', source, 'components/a.tsx')

  it('ends on a variable reassigned from its own property', () => {
    const walk = 'let n = head\nwhile (n.next) n = n.next\n'
    expect(button(`${walk}const a = <button className={n.cls} />`)).toBe(0)
  })

  it('reads a class glued on after a finished one', () => {
    expect(button("<button className={`${KIT_BTN} ml-2${on ? ' bg-red-500' : ''}`} />")).toBe(1)
    expect(button("<button className={`${KIT_BTN} w-[${on ? 'text-x' : 'b'}]`} />")).toBe(0)
  })

  it('keeps the property through a filter', () => {
    const T = "const T = [{ id: 'to-do', plain: 'ml-2', c: 'bg-card' }]\n"
    const use = (key: string) =>
      `${T}const a = T.filter(Boolean).map((t) => <button className={t.${key}} />)`
    expect(button(use('plain'))).toBe(0)
    expect(button(use('c'))).toBe(1)
  })

  it('reads an object key as a class only in a joiner', () => {
    expect(
      button("const M = { 'text-only': KIT_BTN }\nconst a = <button className={M[k]} />")
    ).toBe(0)
    expect(
      button(
        "import { Status } from './types'\nconst M = { [Status.A]: KIT_BTN }\nconst a = <button className={M[k]} />"
      )
    ).toBe(0)
    expect(button("<button className={clsx(KIT_BTN, { 'bg-card': on })} />")).toBe(1)
  })

  it('leaves out classes that draw nothing', () => {
    expect(button('<button className="border-transparent bg-center bg-no-repeat" />')).toBe(0)
  })
})
