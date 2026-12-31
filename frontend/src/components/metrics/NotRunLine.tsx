/**
 * A picked session the season on screen did not run (the season was changed, or an old link opened): said above the
 * page, never quietly dropped (#3513). With no picked session left, what the page shows.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useCurrentYear } from '../../hooks/useCurrentYear'
import { useMetricsSession } from '../../hooks/useMetricsSession'
import type { MetricsSession } from '../../hooks/useMetricsSessions'
import { scopeWho } from '../../pages/metrics/scopeLine'
import { andList } from '../../utils/andList'
import { queryKeys } from '../../utils/queryKeys'
import { pickedSessionName } from '../../utils/sessionName'

export function NotRunLine() {
  const { currentYear } = useCurrentYear()
  const session = useMetricsSession()
  const queryClient = useQueryClient()
  const { notRun, pick } = session
  if (notRun.length === 0) return null

  // The season they were picked in has just been on screen, so its list is still here; a link opened cold has none.
  const seen = queryClient
    .getQueriesData<MetricsSession[]>({ queryKey: queryKeys.metricsSessionsRoot() })
    .flatMap(([, sessions]) => sessions ?? [])
  const names = notRun.flatMap((id) => seen.filter((s) => s.cm_id === id).slice(0, 1))
  const unnamed = notRun.length - names.length
  const words = [
    ...names.map(pickedSessionName),
    ...(unnamed > 0
      ? [
          `${String(unnamed)} ${names.length > 0 ? 'other ' : ''}picked session${unnamed === 1 ? '' : 's'}`,
        ]
      : []),
  ]
  const ending =
    pick.sessions.length > 0
      ? `, so ${notRun.length === 1 ? 'it isn’t' : 'they aren’t'} counted here.`
      : `. This page shows ${scopeWho(session)}.`
  return (
    <p className="text-muted-foreground mb-4 text-sm">
      {`${andList(words)} didn’t run in ${String(currentYear)}${ending}`}
    </p>
  )
}
