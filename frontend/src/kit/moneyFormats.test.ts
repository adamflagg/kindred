import { describe, expect, it } from 'vitest'
import { MINUS } from '../utils/numberFormat'
import { formatDollarsLocale, formatRoundDollars, formatSignedDollarsLocale } from './moneyFormats'

// The pre-move bodies, copied as the oracle (ForecastPage fmtCurrency / fmtSignedCurrency, todayModel money).
function oldFmtSignedCurrency(value: number | null): string {
  if (value === null) return '---'
  const abs = Math.abs(value).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })
  if (value > 0) return `+$${abs}`
  if (value < 0) return `${MINUS}$${abs}`
  return `$${abs}`
}
function oldFmtCurrency(value: number | null): string {
  if (value === null) return '---'
  return `$${value.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
}
const oldMoney = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`

const SAMPLES = [0, 1800, -1200, 941978.5]

describe('moneyFormats', () => {
  it('formatDollarsLocale(null) is the placeholder', () => {
    expect(formatDollarsLocale(null)).toBe('---')
  })

  it('formatSignedDollarsLocale draws the minus sign and a plus', () => {
    expect(formatSignedDollarsLocale(-1200).startsWith(`${MINUS}$`)).toBe(true)
    expect(formatSignedDollarsLocale(5)).toBe('+$5')
    expect(formatSignedDollarsLocale(null)).toBe('---')
  })

  it('formatRoundDollars rounds to whole dollars', () => {
    expect(formatRoundDollars(1800.4)).toBe('$1,800')
  })

  it.each(SAMPLES)('matches the pre-move output for %s', (n) => {
    expect(formatDollarsLocale(n)).toBe(oldFmtCurrency(n))
    expect(formatSignedDollarsLocale(n)).toBe(oldFmtSignedCurrency(n))
    expect(formatRoundDollars(n)).toBe(oldMoney(n))
  })
})
