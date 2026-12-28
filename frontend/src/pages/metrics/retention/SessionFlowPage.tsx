/**
 * SessionFlowPage - Sankey flow diagram for session transitions.
 *
 * Shows how campers flow between sessions (prior year → current year).
 * Bunk retention heatmap has been moved to its own dedicated tab (BunkRetentionPage).
 */

import { useMemo } from 'react'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useRetentionMetrics } from '../../../hooks/useMetrics'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useAddedIn } from '../../../hooks/useAddedIn'
import { useMetricsSessions } from '../../../hooks/useMetricsSessions'
import { sessionFlowToSankeyData } from '../../../utils/retentionTransforms'
import { AddedInLine } from '../../../components/metrics/AddedInLine'
import { SessionFlowSankey } from '../../../components/metrics/SessionFlowSankey'
import { QueryGuard } from '../../../kit/QueryGuard'
import {
  buildSessionDateLookup,
  buildSessionTypeLookup,
  compareByDateCampThenQuest,
} from '../../../utils/sessionUtils'

/** Build a camp-then-quest comparator from session records */
function buildComparator(
  sessions: Array<{ name: string; start_date: string; session_type: string }>
) {
  if (sessions.length === 0) return undefined
  const dateLookup = buildSessionDateLookup(sessions)
  const typeLookup = buildSessionTypeLookup(sessions)
  return (a: string, b: string) => compareByDateCampThenQuest(a, b, dateLookup, typeLookup)
}

export default function SessionFlowPage() {
  const { currentYear } = useCurrentYear()
  const { sessions, filterOptions, includeTeenPipeline } = useMetricsSession()
  const priorYear = currentYear - 1

  // Fetch prior year sessions for source-side ordering
  const { data: priorSessions = [], isLoading: priorLoading } = useMetricsSessions(priorYear)

  // Each side gets its own year's date/type lookups for correct ordering
  const comparators = useMemo(
    () => ({
      source: buildComparator(priorSessions),
      target: buildComparator(sessions),
    }),
    [sessions, priorSessions]
  )

  const { data, isLoading, error, refetch, isPlaceholderData } = useRetentionMetrics(
    priorYear,
    currentYear,
    filterOptions,
    includeTeenPipeline
  )
  const addedIn = useAddedIn(data)

  return (
    <div className="space-y-4">
      <QueryGuard
        onRetry={() => void refetch()}
        isPlaceholderData={isPlaceholderData}
        loadingLabel={String(currentYear)}
        isLoading={isLoading || priorLoading}
        error={error}
        data={data}
        label="session flow"
        emptyMessage="No session flow data available"
      >
        {(data) => {
          const sankeyData = sessionFlowToSankeyData(data.session_flow, comparators)
          return sankeyData ? (
            <div className="space-y-4">
              {/* Each added session is a box of its own on last year's side: say why it is there */}
              <AddedInLine rows={addedIn} year={currentYear} priorYear={priorYear} className="" />
              <div data-tour="retention-flow-sankey">
                <SessionFlowSankey
                  data={sankeyData}
                  title={`Session Flow: ${priorYear} → ${currentYear}`}
                />
              </div>
            </div>
          ) : null
        }}
      </QueryGuard>
    </div>
  )
}
