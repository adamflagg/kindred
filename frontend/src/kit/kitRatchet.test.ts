import { describe, expect, it } from 'vitest'

import { compare, countHits, type Baseline } from './kitRatchet'

const empty = (): Baseline => ({ nativeSelect: {}, listboxImport: {}, rawTable: {}, csvBypass: {} })

describe('countHits', () => {
  it('counts each native select, and not a word that starts with select', () => {
    expect(countHits('nativeSelect', '<select value={a}>\n<select\n  value={b}>', 'a.tsx')).toBe(2)
    expect(countHits('nativeSelect', '<selectable />', 'a.tsx')).toBe(0)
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

  it('counts each raw table, and not a word that starts with table', () => {
    expect(countHits('rawTable', '<table className="x">\n<table>', 'a.tsx')).toBe(2)
    expect(countHits('rawTable', '<tableau />', 'a.tsx')).toBe(0)
  })

  it('counts a CSV download that does not go through the kit button', () => {
    const bypass = "import { downloadCsv } from '../utils/csvExport'\ndownloadCsv(content, name)"
    expect(countHits('csvBypass', bypass, 'a.tsx')).toBe(1)
    expect(
      countHits('csvBypass', `import { AidCsvButton } from '../kit/CsvButton'\n${bypass}`, 'a.tsx')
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
    expect(countHits('csvBypass', `${renamed}\n<AidCsvButton onDownload={x} />`, 'a.tsx')).toBe(0)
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
