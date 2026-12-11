import { describe, expect, it } from 'vitest'

import { compare, countHits, type Baseline } from './kitRatchet'

const empty = (): Baseline => ({ nativeSelect: {}, listboxImport: {}, rawTable: {}, csvBypass: {} })

describe('countHits', () => {
  it('counts each native select, and not a word that starts with select', () => {
    expect(countHits('nativeSelect', '<select value={a}>\n<select\n  value={b}>')).toBe(2)
    expect(countHits('nativeSelect', '<selectable />')).toBe(0)
  })

  it('counts a Headless UI Listbox import once per file', () => {
    expect(
      countHits('listboxImport', "import { Listbox, ListboxButton } from '@headlessui/react'")
    ).toBe(1)
    expect(countHits('listboxImport', "import { Dialog } from '@headlessui/react'")).toBe(0)
  })

  it('counts each raw table, and not a word that starts with table', () => {
    expect(countHits('rawTable', '<table className="x">\n<table>')).toBe(2)
    expect(countHits('rawTable', '<tableau />')).toBe(0)
  })

  it('counts a CSV download that does not go through the kit button', () => {
    const bypass = "import { downloadCsv } from '../utils/csvExport'\ndownloadCsv(content, name)"
    expect(countHits('csvBypass', bypass)).toBe(1)
    expect(
      countHits('csvBypass', `import { AidCsvButton } from '../kit/CsvButton'\n${bypass}`)
    ).toBe(0)
    expect(
      countHits('csvBypass', `import { useReportExport } from './useReportExport'\n${bypass}`)
    ).toBe(0)
  })

  it('does not count a file that only borrows a helper from the CSV module', () => {
    expect(countHits('csvBypass', "import { slugify } from '../utils/csvExport'")).toBe(0)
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

  it('asks for the baseline to come down when a count falls or a file is gone', () => {
    const base = { ...empty(), csvBypass: { 'a.tsx': 1, 'gone.tsx': 1 } }
    const problems = compare(base, { ...empty(), csvBypass: {} })
    expect(problems).toEqual([
      expect.stringContaining('csvBypass a.tsx: baseline says 1, now 0 — lower it to 0'),
      expect.stringContaining('csvBypass gone.tsx: baseline says 1, now 0 — lower it to 0'),
    ])
  })
})
