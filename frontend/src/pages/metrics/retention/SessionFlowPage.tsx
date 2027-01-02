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
import { useSessionOrder } from '../../../hooks/useSessionOrder'
import { sessionFlowToSankeyData } from '../../../utils/retentionTransforms'
import { pickedSessionName } from '../../../utils/sessionName'
import { FollowsNote } from '../../../components/metrics/FollowsNote'
import { AddedInLine } from '../../../components/metrics/AddedInLine'
import { SessionDatesFailed } from '../../../components/metrics/SessionDatesFailed'
import { SessionFlowSankey } from '../../../components/metrics/SessionFlowSankey'
import { QueryGuard } from '../../../kit/QueryGuard'
import { EmptyPanel } from '../../../kit/States'
import {
  buildSessionDateLookup,
  buildSessionTypeLookup,
  compareByDateCampThenQuest,
} from '../../../utils/sessionUtils'

/** Build a camp-then-quest comparator from session records */
function buildComparator(
  sessions: Array<{ name: string; start_date: string; session_type: string }> = []
) {
  if (sessions.length === 0) return undefined
  const dateLookup = buildSessionDateLookup(sessions)
  const typeLookup = buildSessionTypeLookup(sessions)
  return (a: string, b: string) => compareByDateCampThenQuest(a, b, dateLookup, typeLookup)
}

export default function SessionFlowPage() {
  const { currentYear } = useCurrentYear()
  const { filterOptions, includeTeenPipeline } = useMetricsSession()
  const priorYear = currentYear - 1

  // Each side stands in its own season's order
  const last = useSessionOrder(priorYear)
  const now = useSessionOrder(currentYear)
  const comparators = useMemo(
    () => ({ source: buildComparator(last.sessions), target: buildComparator(now.sessions) }),
    [last.sessions, now.sessions]
  )

  const { data, isLoading, error, refetch, isPlaceholderData } = useRetentionMetrics(
    priorYear,
    currentYear,
    filterOptions,
    includeTeenPipeline
  )
  const addedIn = useAddedIn(data, priorYear)

  return (
    <div className="space-y-4">
      <QueryGuard
        onRetry={() => void refetch()}
        isPlaceholderData={isPlaceholderData || last.busy || now.busy}
        loadingLabel={String(currentYear)}
        isLoading={isLoading || last.isLoading || now.isLoading}
        error={error}
        data={data}
        label="session flow"
        emptyMessage="No session flow data available"
      >
        {(data) => {
          // The boxes go by the names the line above them and the picker use
          const sankeyData = sessionFlowToSankeyData(data.session_flow, comparators, {
            source: (name) => pickedSessionName({ name, year: priorYear }),
            target: (name) => pickedSessionName({ name, year: currentYear }),
          })
          const follows = (
            <FollowsNote year={currentYear} priorYear={priorYear} view={filterOptions} />
          )
          return sankeyData ? (
            <div className="space-y-4">
              <SessionDatesFailed last={last} now={now} />
              {/* Each added session is a box of its own on last year's side: say why it is there */}
              <AddedInLine rows={addedIn} year={currentYear} priorYear={priorYear} className="" />
              {follows}
              <div data-tour="retention-flow-sankey">
                <SessionFlowSankey
                  data={sankeyData}
                  title={`Session Flow: ${priorYear} → ${currentYear}`}
                />
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {follows}
              <EmptyPanel title="No session flow data available" />
            </div>
          )
        }}
      </QueryGuard>
    </div>
  )
}
