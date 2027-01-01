/** What a test picks on an Analytics page, as `MetricsSessionContext` gives it to the page. */
import type { MetricsSessionContextType } from '../hooks/useMetricsSession'
import type { MetricsSession } from '../hooks/useMetricsSessions'
import { metricsFilter } from '../hooks/useMetrics'
import { namedPick } from '../pages/metrics/scopeLine'
import { pickTypes, readPick, sentPick, type AnalyticsPick } from '../utils/analyticsPick'

type PickFields = Pick<
  MetricsSessionContextType,
  | keyof ReturnType<typeof namedPick>
  | 'pick'
  | 'pickedSessions'
  | 'pickedLengths'
  | 'activeSessionTypes'
  | 'sessionTypesParam'
  | 'filterOptions'
  | 'durationParam'
  | 'notRun'
>

/** Every field that follows from the pick an address holds: `picked('?session=1002,1004', sessions)`. */
export function picked(search: string, sessions: readonly MetricsSession[] = []): PickFields {
  const pick = readPick(new URLSearchParams(search))
  const types = pickTypes(pick)
  const filterOptions = metricsFilter({ sessionTypes: types.join(','), ...sentPick(pick) })
  return {
    ...namedPick(pick, sessions),
    pick,
    pickedSessions: filterOptions.sessionCmId ?? null,
    pickedLengths: pick.lengths,
    activeSessionTypes: types,
    sessionTypesParam: types.join(','),
    filterOptions,
    durationParam: filterOptions.duration,
    notRun: [],
  }
}

interface NamedFields {
  selectedSessionCmId?: number | null
  selectedTeenType?: 'scit' | 'tli' | null
  selectedDuration?: string | null
  viewMode?: string | null
}

/** The pick a mock context names field by field, for the parts that read the pick itself. */
export function pickNamed(fields: NamedFields): AnalyticsPick {
  const params = new URLSearchParams()
  if (fields.selectedSessionCmId) params.set('session', String(fields.selectedSessionCmId))
  if (fields.selectedTeenType) params.set('teen', fields.selectedTeenType)
  if (fields.selectedDuration) params.set('duration', fields.selectedDuration)
  if (fields.viewMode) params.set('view', fields.viewMode)
  return readPick(params)
}
