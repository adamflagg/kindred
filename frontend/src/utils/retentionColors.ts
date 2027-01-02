/**
 * Shared retention color coding used by SessionBunkHeatmap and StaffCabinAnalysisPage.
 *
 * Green (>=60%), amber (40-60%), red (<40%).
 */
import { HEAT_TONE, HEAT_WASH } from '../kit/charts/chartLook'
import { CELL_BG } from '../kit/kitStyles'

function bandOf(rate: number): keyof typeof HEAT_TONE {
  const pct = Math.round(rate * 100)
  if (pct >= 60) return 'high'
  return pct >= 40 ? 'mid' : 'low'
}

export const getRetentionCellColor = (rate: number): string =>
  `${HEAT_TONE[bandOf(rate)]} text-white`

/** The same colour for a pinned cell, over the card's own fill. */
export const getPinnedRetentionColor = (rate: number): string =>
  `${CELL_BG} ${HEAT_WASH[bandOf(rate)]} text-white`
