/** Reports' cells, Copy and CSV (spec §9.7 RPT-33; §11; D74). */
import { describe, expect, it } from 'vitest'

import {
  averageValue,
  countValue,
  formatPct,
  moneyValue,
  pctValue,
  reportCsv,
  reportText,
  textValue,
} from './report'

describe('a cell', () => {
  it('shows "—" for nothing there and "0" or "$0" for a real zero (D74)', () => {
    expect(reportText(countValue(null))).toBe('—')
    expect(reportText(countValue(0))).toBe('0')
    expect(reportText(moneyValue(null))).toBe('—')
    expect(reportText(moneyValue(0))).toBe('$0')
    expect(formatPct(null)).toBe('—')
  })

  it('shows a percentage to the one decimal the server sent (§9.7)', () => {
    expect(reportText(pctValue(42.5))).toBe('42.5%')
    expect(reportText(pctValue(100))).toBe('100.0%')
  })

  it('writes plain signed numbers in the CSV, and nothing for "—" (§11)', () => {
    expect(reportCsv(moneyValue(-1200))).toBe('-1200')
    expect(reportCsv(moneyValue(2399.72))).toBe('2399.72')
    expect(reportCsv(countValue(1293))).toBe('1293')
    expect(reportCsv(pctValue(42.5))).toBe('42.5')
    expect(reportCsv(pctValue(null))).toBe('')
  })
})

describe('a cell with a note under its figure (R3)', () => {
  it('builds a pct with a note through pctValue', () => {
    expect(pctValue(60, '51–55%: above')).toEqual({ kind: 'pct', value: 60, note: '51–55%: above' })
    expect(pctValue(60)).toEqual({ kind: 'pct', value: 60 })
    expect(pctValue(null, undefined)).toEqual({ kind: 'pct', value: null })
  })
})

describe('averageValue', () => {
  it('shows an average in whole dollars, as the mocks do, on screen, in Copy and in the CSV', () => {
    expect(reportText(averageValue(2744.44))).toBe('$2,744')
    expect(reportText(averageValue(2480.52))).toBe('$2,481')
    expect(reportCsv(averageValue(2983.62))).toBe('2984')
    expect(reportText(averageValue(null))).toBe('—')
    expect(reportText(averageValue(undefined))).toBe('—')
  })
})

describe('textValue with its own CSV', () => {
  it('shows the words on screen and in Copy, and writes the plain signed number to the CSV (§11)', () => {
    const cell = textValue('$40,000 under', '-40000')
    expect(reportText(cell)).toBe('$40,000 under')
    expect(reportCsv(cell)).toBe('-40000')
    expect(reportCsv(textValue('Tier 1'))).toBe('Tier 1')
  })
})
