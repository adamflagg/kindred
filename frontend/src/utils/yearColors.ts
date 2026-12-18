/**
 * Stable year-to-color mapping for multi-year charts.
 *
 * Colors are assigned by offset from the most recent year,
 * so toggling between 3 and 5 years keeps colors consistent.
 * The palette itself lives in the kit (YEAR_PALETTE: gold for the most recent year, then green, blue, purple, red).
 */

import { CHART_GREY, YEAR_PALETTE } from '../kit/charts/chartLook'

export function getYearColor(year: number, maxYear: number): string {
  const offset = maxYear - year
  return YEAR_PALETTE[offset] ?? CHART_GREY
}
