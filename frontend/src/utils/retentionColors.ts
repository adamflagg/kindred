/**
 * Shared retention color coding used by SessionBunkHeatmap and StaffCabinAnalysisPage.
 *
 * Green (>=60%), amber (40-60%), red (<40%).
 */
import { HEAT_TONE } from '../kit/charts/chartLook'

export function getRetentionCellColor(rate: number): string {
  const pct = Math.round(rate * 100)
  if (pct >= 60) return `${HEAT_TONE.high} text-white`
  if (pct >= 40) return `${HEAT_TONE.mid} text-white`
  return `${HEAT_TONE.low} text-white`
}
