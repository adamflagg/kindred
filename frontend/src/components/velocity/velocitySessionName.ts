import type { PriorYearSessionSummary, VelocityCurve } from '../../types/velocity'
import { detailSessionName } from '../../utils/sessionName'

/**
 * What Velocity and Trends > Cancellations call a session: a camp session goes by the name staff gave it in its own
 * season. Only for printing: rows are sorted and matched by CampMinder's name and number.
 */
export function velocitySessionName({
  session_name: name,
  session_cm_id: cmId,
  year,
}: Pick<
  VelocityCurve | PriorYearSessionSummary,
  'session_name' | 'session_cm_id' | 'year'
>): string {
  return name == null ? `Session ${String(cmId)}` : detailSessionName(name, year)
}
