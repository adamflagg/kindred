/** Prices beside aid, invented (kindred#3668), in the shape of `PricesResponse`: every figure is made up. */
import type { ApiAidPrices, ApiAidPricesRow } from '../../../types/api-types'

export const pricesRow = (over: Partial<ApiAidPricesRow> = {}): ApiAidPricesRow => ({
  year: 2026,
  to_date: false,
  price_per_day: 251.5,
  price_change_pct: 4.8,
  fees: 1_673_576.25,
  aid: 183_709.5,
  aid_pct_of_fees: 11,
  aid_pct_of_recipient_fees: 38,
  pct_of_campers: 29.5,
  enrolled: 1461,
  new: 160,
  waitlisted: 68,
  no_spot: 31,
  unpriced: [],
  ...over,
})

export const PRICES: ApiAidPrices = {
  year: 2027,
  figures_on: '2027-06-03',
  rows: [
    pricesRow({ year: 2025, price_per_day: 240, price_change_pct: null, fees: 1_681_580 }),
    pricesRow(),
    pricesRow({
      year: 2027,
      to_date: true,
      price_per_day: 247,
      price_change_pct: -1.8,
      fees: 1_910_104,
      aid: 0,
      aid_pct_of_fees: null,
      aid_pct_of_recipient_fees: null,
      pct_of_campers: null,
    }),
  ],
}
