/**
 * Reports › Year over year, prices beside aid (kindred#3668; the approved mock of 2026-12-23): what camp cost beside how
 * much of the fees aid covered, a row a season. Pure. Every figure, % and change is the server's (D21); null is "not
 * known" and reads "—". The words say what moved together and never that a price was the reason.
 */
import type { ApiAidPrices, ApiAidPricesRow } from '../../../types/api-types'
import {
  countValue,
  formatPct,
  pctValue,
  textValue,
  moneyValue,
  type ReportColumn,
  type ReportHeading,
  type ReportRow,
  type ReportValue,
} from '../../../kit/report'
import type { AidView } from '../view/asOf'
import { aidCsvFilename } from '../export/csvName'
import { yearCell } from './committeeCells'
import type { NoteOf } from './statisticsModel'

export const PRICES_DESCRIPTION =
  'summer programs · what camp costs, and how much of the fees aid covers'

/** Always on screen under the table, so nobody reads the table without it. */
export const PRICES_READING =
  "The seasons show what moved together. They can't show that a price changed who came."

/**
 * What Aid holds that the rest of the row doesn't. Development's summer group takes every teen program, the winter
 * retreat included (session type "teen"); Analytics' summer counts, which the other columns are, don't.
 */
export const PRICES_RETREAT =
  "Aid includes the winter retreat's, as on Development. Fees, Enrolled and Waitlist leave the retreat out."

export function pricesColumns(noteOf: NoteOf): ReportColumn[] {
  const price = 'Price'
  const money = 'Fees and aid'
  const covers = 'How much aid covers'
  return [
    { key: 'season', header: 'Season' },
    {
      key: 'perDay',
      header: 'Average a day',
      group: price,
      note: noteOf('prices_per_day'),
      divider: 'before',
      title: 'Camp session prices ÷ the days those campers were enrolled for',
    },
    { key: 'change', header: 'vs year before', group: price },
    { key: 'fees', header: 'Fees', group: money, note: noteOf('prices_fees'), divider: 'before' },
    { key: 'aid', header: 'Aid', group: money, note: noteOf('prices_aid') },
    {
      key: 'pctFees',
      header: '% of all fees',
      group: covers,
      note: noteOf('prices_cover'),
      divider: 'before',
      strong: true,
      title: "Aid as a share of every enrolled camper's summer fees",
    },
    {
      key: 'pctTheirs',
      header: "% of recipients' fees",
      group: covers,
      title: 'Aid as a share of the fees of the campers who got it',
    },
    {
      key: 'pctCampers',
      header: '% of campers',
      group: covers,
      title: 'Campers with aid as a share of enrolled campers',
    },
    {
      key: 'enrolled',
      header: 'Campers',
      group: 'Enrolled',
      note: noteOf('prices_who'),
      divider: 'before',
    },
    { key: 'new', header: 'New', group: 'Enrolled' },
    {
      key: 'waitlisted',
      header: 'Waitlisted',
      group: 'Waitlist',
      note: noteOf('prices_waitlist'),
      divider: 'before',
    },
    {
      key: 'noSpot',
      header: 'No spot at all',
      group: 'Waitlist',
      title: 'Waitlisted, and enrolled in no other summer session',
    },
  ]
}

/** "+5.0%", "−1.8%": the change on the season before; the CSV takes the plain signed number. */
function changeValue(pct: number | null): ReportValue {
  if (pct === null) return textValue('—', '')
  return textValue(`${pct < 0 ? '−' : '+'}${formatPct(Math.abs(pct))}`, pct.toFixed(1))
}

const cells = (row: ApiAidPricesRow): ReportValue[] => [
  yearCell(row.year, row.to_date),
  moneyValue(row.price_per_day),
  changeValue(row.price_change_pct),
  moneyValue(row.fees),
  moneyValue(row.aid),
  pctValue(row.aid_pct_of_fees),
  pctValue(row.aid_pct_of_recipient_fees),
  pctValue(row.pct_of_campers),
  countValue(row.enrolled),
  countValue(row.new),
  countValue(row.waitlisted),
  countValue(row.no_spot),
]

export function pricesRows(prices: ApiAidPrices): ReportRow[] {
  return prices.rows.map((row) => ({
    key: `prices-${String(row.year)}`,
    kind: 'body',
    cells: cells(row),
  }))
}

/** The seasons whose fees are blank because an enrolled session has no price. Null when there are none. */
export function unpricedWords(prices: ApiAidPrices): string | null {
  const short = prices.rows.filter((row) => row.unpriced.length > 0)
  if (short.length === 0) return null
  const seasons = short.map((row) => `${String(row.year)} (${row.unpriced.join(', ')})`)
  return `Blank for want of a price: ${seasons.join(' · ')}. A total without it would read too low.`
}

export function pricesHeading(prices: ApiAidPrices): ReportHeading {
  return {
    title: 'Prices beside aid, year over year',
    season: prices.year,
    figuresOn: prices.figures_on,
    live: true,
    basis: null,
  }
}

export const pricesCsvName = (view: AidView): string =>
  aidCsvFilename({ surface: 'reports', view: 'year-over-year-prices', season: view.year })
