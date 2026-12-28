/**
 * BunkRetentionPage - Dedicated bunk retention heatmap tab.
 *
 * Calls useRetentionMetrics WITHOUT session filter params so the heatmap
 * always shows the true picture: "of campers in last year's bunk,
 * how many came back to camp at all?" — regardless of session dropdown.
 */

import { useMemo } from 'react'
import { BedDouble } from 'lucide-react'
import { Permission } from '../../../constants/permissions'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useRetentionMetrics } from '../../../hooks/useMetrics'
import { usePermissions } from '../../../hooks/usePermissions'
import { useMetricsSessions } from '../../../hooks/useMetricsSessions'
import { useBunkStaff } from '../../../hooks/useBunkStaff'
import { buildSessionDateLookup } from '../../../utils/sessionUtils'
import { SessionBunkHeatmap } from '../../../components/metrics/SessionBunkHeatmap'
import { Busy, FailedLine, QueryGuard } from '../../../kit/QueryGuard'
import { EmptyPanel } from '../../../kit/States'
export default function BunkRetentionPage() {
  const { currentYear } = useCurrentYear()

  const priorYear = currentYear - 1

  // No session filter params — always unfiltered
  const { data, isLoading, error, refetch, isPlaceholderData } = useRetentionMetrics(
    priorYear,
    currentYear
  )

  // For people with Staff retention, as on Staff Analysis (ruling 281). Season 0 asks nothing.
  const { hasPermission } = usePermissions()
  const {
    data: bunkStaffData,
    isError: staffFailed,
    refetch: refetchStaff,
  } = useBunkStaff(hasPermission(Permission.STAFF_HIRING) ? priorYear : 0)

  // The rows are last year's sessions, so they stand in last year's order.
  const {
    data: priorSessions,
    isLoading: sessionsLoading,
    isPlaceholderData: otherSeasonsOrder,
    isError: sessionsFailed,
    refetch: refetchSessions,
  } = useMetricsSessions(priorYear)
  const sessionDateLookup = useMemo(
    () => buildSessionDateLookup(priorSessions ?? []),
    [priorSessions]
  )

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-foreground flex items-center gap-2 text-lg font-semibold">
            <BedDouble className="text-primary h-5 w-5" />
            Returning Campers by {priorYear} Bunk
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Percentage of campers from each bunk who returned to camp in any form
          </p>
        </div>
      </div>

      <QueryGuard
        onRetry={() => void refetch()}
        isPlaceholderData={isPlaceholderData || otherSeasonsOrder}
        loadingLabel={String(currentYear)}
        isLoading={isLoading || sessionsLoading}
        error={error}
        data={data}
        label="bunk retention"
        emptyMessage="No bunk retention data available"
      >
        {(data) =>
          data.by_session_bunk ? (
            <Busy
              busy={false}
              what={undefined}
              refreshFailed={staffFailed}
              failedWords={bunkStaffData ? undefined : 'The counselors could not be loaded.'}
              onRetry={() => void refetchStaff()}
            >
              {sessionsFailed && !priorSessions && (
                <FailedLine onRetry={() => void refetchSessions()}>
                  Last year&apos;s session dates could not be loaded, so the sessions may be out of
                  order.
                </FailedLine>
              )}
              <div data-tour="retention-bunks-heatmap">
                <SessionBunkHeatmap
                  data={data.by_session_bunk}
                  sessionDateLookup={sessionDateLookup}
                  bunkStaff={bunkStaffData}
                  year={currentYear}
                />
              </div>
            </Busy>
          ) : (
            <EmptyPanel title="No bunk retention data available" />
          )
        }
      </QueryGuard>
    </div>
  )
}
