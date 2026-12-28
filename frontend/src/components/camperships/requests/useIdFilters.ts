import { useMemo } from 'react'

import { useAidHistoryOperation } from '../../../hooks/camperships/useAidHistory'
import { useAidReportRequests } from '../../../hooks/camperships/useAidReportRequests'
import { useAidToday } from '../../../hooks/camperships/useAidToday'
import { opRequestIds } from './opFilter'
import { bothIds, reportRequestIds, type ReportAddress } from './reportFilter'
import { todayRequestIds, type ListedLine } from './todayFilter'

/** The URL's filters that name exact requests. */
export interface IdFilters {
  readonly op: string | null
  readonly report: ReportAddress | null
  readonly today: ListedLine | null
}

/**
 * The reads behind `?op=`, `?report=` and `?today=`, and the requests they leave. The grid and the household page's walk
 * both read them here, so Next steps through exactly the rows the grid showed.
 */
export function useIdFilters({ op, report, today }: IdFilters) {
  const opRead = useAidHistoryOperation(op ?? '', { enabled: op !== null })
  // While the operation loads (or failed), an empty set: the grid shows none of its rows rather than all of them.
  const opIds = useMemo(
    () => (op === null ? null : (opRequestIds(opRead.data) ?? new Set<string>())),
    [op, opRead.data]
  )
  // A Reports count's requests (slice 4 J): the same empty set while the ids read is out or failed.
  const reportRead = useAidReportRequests(report)
  const reportIds = useMemo(
    () => (report === null ? null : (reportRequestIds(reportRead.data) ?? new Set<string>())),
    [report, reportRead.data]
  )
  // A Today line's requests (Today › Open): the same empty set while Today is out, failed or has no such line.
  const todayRead = useAidToday({ enabled: today !== null })
  const todayListed = useMemo(
    () =>
      today === null || todayRead.data === undefined
        ? null
        : todayRequestIds(todayRead.data, today),
    [today, todayRead.data]
  )
  const ids = useMemo(
    () =>
      bothIds(
        bothIds(opIds, reportIds),
        today === null ? null : (todayListed ?? new Set<string>())
      ),
    [opIds, reportIds, today, todayListed]
  )
  return { opRead, opIds, reportRead, todayRead, todayListed, ids }
}
