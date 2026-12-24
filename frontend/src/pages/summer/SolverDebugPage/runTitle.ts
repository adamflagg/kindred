import { formatDateLook } from '../../../kit/dateFormats'
import type { SolverRun } from '../../../hooks/useSolverRuns'

/** When a run was made, on camp time ("May 8, 3:14 AM"); '' for a run with no readable stamp. */
export function runTime(run: SolverRun): string {
  const created = run.created ? new Date(run.created) : null
  return created && !Number.isNaN(created.getTime())
    ? formatDateLook(created, 'usMonthDayTime')
    : ''
}

export function buildRunTitle(run: SolverRun): string {
  const sweep = run.details?.sweep_label?.trim() || undefined
  const source = run.details?.source_label?.trim() || 'Solver run'
  const parts = [sweep, source, runTime(run)].filter((p): p is string => Boolean(p))
  return parts.join(' · ')
}
