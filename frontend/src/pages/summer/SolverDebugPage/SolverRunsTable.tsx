import { Zap } from 'lucide-react'
import { Fragment } from 'react'

import { REPO_URL } from '../../../constants/repo'
import { Chip } from '../../../kit/Chip'
import type { ChipTone } from '../../../kit/chipLooks'
import { campDay, formatCampTime, formatShortDate } from '../../../kit/dates'
import { TABLE_LOOK } from '../../../kit/tableLooks'

import { formatMetric, getMetric } from './metricRegistry'
import { pickStat } from './pickStat'

import type { SolverRun } from '../../../hooks/useSolverRuns'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

const LOOK = TABLE_LOOK.solverRuns

interface SolverRunsTableProps {
  runs: SolverRun[]
  visibleColumns: string[]
  pinnedRunIds: string[] // index 0 = slot A, index 1 = slot B
  onTogglePin: (runId: string) => void
  onRowClick: (run: SolverRun) => void
  hasNextPage?: boolean
  fetchNextPage?: () => void
  totalItems?: number
}

function effectiveStatus(run: SolverRun): string | undefined {
  // OR-Tools terminal status wins when present; otherwise show PB lifecycle.
  return run.stats?.status ?? run.status
}

function effectiveStatusLabel(status: string | undefined): string {
  if (!status) return '—'
  if (status === 'started' || status === 'running') return 'running'
  if (status === 'pending') return 'pending'
  return status // OR-Tools statuses already uppercase
}

function runStatusTone(status?: string): ChipTone {
  switch (status) {
    case 'OPTIMAL':
      return 'ok'
    case 'FEASIBLE':
      return 'amber'
    case 'INFEASIBLE':
    case 'MODEL_INVALID':
      return 'red'
    case 'pending':
      return 'stone'
    case 'started':
    case 'running':
      return 'sky'
    case 'success':
      return 'ok'
    case 'failed':
    case 'error':
      return 'red'
    default:
      return 'stone'
  }
}

export function SolverRunsTable({
  runs,
  visibleColumns,
  pinnedRunIds,
  onTogglePin,
  onRowClick,
  hasNextPage,
  fetchNextPage,
  totalItems,
}: SolverRunsTableProps) {
  const pinSlot = (id: string): 'A' | 'B' | null => {
    const idx = pinnedRunIds.indexOf(id)
    return idx === 0 ? 'A' : idx === 1 ? 'B' : null
  }

  const showCol = (k: string) => visibleColumns.includes(k)

  return (
    <div className="shadow-lodge overflow-x-auto rounded-xl border border-gray-200 bg-white">
      <table className={LOOK.table} style={{ fontVariantNumeric: 'tabular-nums' }}>
        <thead className={LOOK.thead}>
          <tr>
            <th className={LOOK.thPin}>📌</th>
            <th className={LOOK.th}>Time</th>
            {showCol('source') && <th className={LOOK.th}>Source</th>}
            {showCol('budget') && <th className={LOOK.th}>Budget</th>}
            {showCol('status') && <th className={LOOK.th}>Status</th>}
            {showCol('walltime_seconds') && (
              <th className={LOOK.thNum} title={getMetric('walltime_seconds').description}>
                Wall
              </th>
            )}
            {showCol('deterministic_time') && (
              <th className={LOOK.thNum} title={getMetric('deterministic_time').description}>
                Det.work
              </th>
            )}
            {showCol('user_time_seconds') && (
              <th className={LOOK.thNum} title={getMetric('user_time_seconds').description}>
                User
              </th>
            )}
            {showCol('optimality_gap') && (
              <th className={LOOK.thNum} title={getMetric('optimality_gap').description}>
                Gap
              </th>
            )}
            {showCol('gap_integral') && (
              <th className={LOOK.thNum} title={getMetric('gap_integral').description}>
                ∫gap
              </th>
            )}
            {showCol('num_solutions_found') && (
              <th className={LOOK.thNum} title={getMetric('num_solutions_found').description}>
                Sol.
              </th>
            )}
            {showCol('num_branches') && (
              <th className={LOOK.thNum} title={getMetric('num_branches').description}>
                Branches
              </th>
            )}
            {showCol('num_conflicts') && (
              <th className={LOOK.thNum} title={getMetric('num_conflicts').description}>
                Confl.
              </th>
            )}
            {showCol('model_num_variables_constraints') && (
              <th
                className={LOOK.thNum}
                title={`${getMetric('model_num_variables').description} / ${getMetric('model_num_constraints').description}`}
              >
                Vars / Cons
              </th>
            )}
            {showCol('num_booleans') && (
              <th className={LOOK.thNum} title={getMetric('num_booleans').description}>
                Booleans
              </th>
            )}
            {showCol('num_integer_variables') && (
              <th className={LOOK.thNum} title={getMetric('num_integer_variables').description}>
                Integers
              </th>
            )}
            {showCol('num_bool_or') && (
              <th className={LOOK.thNum} title={getMetric('num_bool_or').description}>
                bool_or
              </th>
            )}
            {showCol('mp_request_rate') && (
              <th className={LOOK.thNum} title={getMetric('mp_request_rate').description}>
                Optimized
              </th>
            )}
            {showCol('mp_camper_rate') && (
              <th className={LOOK.thNum} title={getMetric('mp_camper_rate').description}>
                Acceptable
              </th>
            )}
            {showCol('all_request_rate') && (
              <th className={LOOK.thNum} title={getMetric('all_request_rate').description}>
                Request rate
              </th>
            )}
            {showCol('all_camper_rate') && (
              <th className={LOOK.thNum} title={getMetric('all_camper_rate').description}>
                Camper rate
              </th>
            )}
            {showCol('satisfied_request_count') && (
              <th className={LOOK.thNum} title={getMetric('satisfied_request_count').description}>
                Req met
              </th>
            )}
            {showCol('total_requests') && (
              <th className={LOOK.thNum} title={getMetric('total_requests').description}>
                Req total
              </th>
            )}
            {showCol('impossible_requests') && (
              <th className={LOOK.thNum} title={getMetric('impossible_requests').description}>
                Impossible
              </th>
            )}
            {showCol('affected_campers') && (
              <th className={LOOK.thNum} title={getMetric('affected_campers').description}>
                Affected
              </th>
            )}
            {showCol('total_persons') && (
              <th className={LOOK.thNum} title={getMetric('total_persons').description}>
                Persons
              </th>
            )}
            {showCol('total_bunks') && (
              <th className={LOOK.thNum} title={getMetric('total_bunks').description}>
                Bunks
              </th>
            )}
            {showCol('num_workers') && (
              <th className={LOOK.thNum} title={getMetric('num_workers').description}>
                Workers
              </th>
            )}
            {showCol('assignments_changed') && (
              <th className={LOOK.thNum} title={getMetric('assignments_changed').description}>
                Δ assignments
              </th>
            )}
            {showCol('new_assignments') && (
              <th className={LOOK.thNum} title={getMetric('new_assignments').description}>
                New
              </th>
            )}
            {showCol('objective_value') && (
              <th className={LOOK.thNum} title={getMetric('objective_value').description}>
                Objective
              </th>
            )}
            {/* Tier 2 plateau metrics (Stream 2, Phase 2) */}
            {showCol('lp_root_gap') && (
              <th className={LOOK.thNum} title={getMetric('lp_root_gap').description}>
                LP root gap
              </th>
            )}
            {showCol('bound_gain_after_plateau') && (
              <th className={LOOK.thNum} title={getMetric('bound_gain_after_plateau').description}>
                Bound gain
              </th>
            )}
            {showCol('objective_plateau_time') && (
              <th className={LOOK.thNum} title={getMetric('objective_plateau_time').description}>
                Plateau onset
              </th>
            )}
            {showCol('time_to_first_solution') && (
              <th className={LOOK.thNum} title={getMetric('time_to_first_solution').description}>
                Time to 1st
              </th>
            )}
            {showCol('presolve_compression_ratio') && (
              <th
                className={LOOK.thNum}
                title={getMetric('presolve_compression_ratio').description}
              >
                Presolve compression
              </th>
            )}
            {showCol('sha') && <th className={LOOK.th}>SHA</th>}
            {showCol('sweep') && <th className={LOOK.th}>Sweep</th>}
          </tr>
        </thead>
        <tbody className={LOOK.tbody}>
          {runs.map((run, idx) => {
            const slot = pinSlot(run.id)
            const sha = run.details?.git_sha
            const prevSha = idx > 0 ? runs[idx - 1]?.details?.git_sha : undefined
            const showDivider = idx > 0 && sha !== prevSha
            // colspan = pin col + time col + each visible column
            const colSpan = 2 + visibleColumns.length
            return (
              <Fragment key={run.id}>
                {showDivider ? (
                  <tr data-sha-divider className={LOOK.groupRow}>
                    <td colSpan={colSpan} className={LOOK.groupCell}>
                      — {sha ? sha.slice(0, 7) : 'unknown'} —
                    </td>
                  </tr>
                ) : null}
                <tr
                  className={`${LOOK.row} ${
                    slot === 'A' ? 'bg-blue-50/40' : slot === 'B' ? 'bg-orange-50/40' : ''
                  }`}
                  onClick={() => onRowClick(run)}
                >
                  <td className={LOOK.tdPin} onClick={(e) => e.stopPropagation()}>
                    <button
                      aria-label={slot ? `Pin slot ${slot}` : `Pin run ${run.run_id}`}
                      onClick={() => onTogglePin(run.id)}
                      className={BUTTON_LOOK.grayIconSquare}
                    >
                      {slot === 'A' ? (
                        <span className="inline-block h-3 w-3 rounded-full bg-blue-600" />
                      ) : slot === 'B' ? (
                        <span className="inline-block h-3 w-3 rounded-full bg-orange-700" />
                      ) : (
                        <span className="inline-block h-3 w-3 rounded-full border-2 border-gray-300" />
                      )}
                    </button>
                  </td>
                  <td className={LOOK.tdText}>
                    {/* Breaks only between the day and the time: the table is already as wide as the page. */}
                    <span className="whitespace-nowrap">
                      {formatShortDate(campDay(run.created))},
                    </span>{' '}
                    <span className="whitespace-nowrap">{formatCampTime(run.created)}</span>
                  </td>
                  {showCol('source') && (
                    <td className={LOOK.tdNowrap}>{run.details?.source_label ?? '—'}</td>
                  )}
                  {showCol('budget') && (
                    <td className={LOOK.tdMuted}>
                      {run.stats?.time_budget_seconds != null
                        ? `${run.stats.time_budget_seconds}s`
                        : '—'}
                    </td>
                  )}
                  {showCol('status') && (
                    <td className={LOOK.td}>
                      {(() => {
                        const status = effectiveStatus(run)
                        if (!status) return <span className="text-gray-400">—</span>
                        return (
                          <Chip
                            shape="pill"
                            tone={runStatusTone(status)}
                            className={
                              status === 'started' || status === 'running'
                                ? 'animate-pulse'
                                : undefined
                            }
                          >
                            {effectiveStatusLabel(status)}
                          </Chip>
                        )
                      })()}
                    </td>
                  )}
                  {showCol('walltime_seconds') && (
                    <td className={LOOK.tdNum}>
                      {formatMetric('walltime_seconds', run.stats?.walltime_seconds)}
                    </td>
                  )}
                  {showCol('deterministic_time') && (
                    <td className={LOOK.tdNum}>
                      {formatMetric('deterministic_time', run.stats?.deterministic_time)}
                    </td>
                  )}
                  {showCol('user_time_seconds') && (
                    <td className={LOOK.tdNum}>
                      {formatMetric('user_time_seconds', run.stats?.user_time_seconds)}
                    </td>
                  )}
                  {showCol('optimality_gap') && (
                    <td className={LOOK.tdNum}>
                      {formatMetric('optimality_gap', run.stats?.optimality_gap)}
                    </td>
                  )}
                  {showCol('gap_integral') && (
                    <td className={LOOK.tdNum}>
                      {formatMetric('gap_integral', run.stats?.gap_integral)}
                    </td>
                  )}
                  {showCol('num_solutions_found') && (
                    <td className={LOOK.tdNum}>
                      {formatMetric('num_solutions_found', run.stats?.num_solutions_found)}
                    </td>
                  )}
                  {showCol('num_branches') && (
                    <td className={LOOK.tdNum}>
                      {formatMetric('num_branches', run.stats?.num_branches)}
                    </td>
                  )}
                  {showCol('num_conflicts') && (
                    <td className={LOOK.tdNum}>
                      {formatMetric('num_conflicts', run.stats?.num_conflicts)}
                    </td>
                  )}
                  {showCol('model_num_variables_constraints') && (
                    <td className={LOOK.tdNum}>
                      {formatMetric('model_num_variables', run.stats?.model_num_variables)} /{' '}
                      {formatMetric('model_num_constraints', run.stats?.model_num_constraints)}
                    </td>
                  )}
                  {showCol('num_booleans') && (
                    <td className={LOOK.tdNum}>
                      {formatMetric('num_booleans', run.stats?.num_booleans)}
                    </td>
                  )}
                  {showCol('num_integer_variables') && (
                    <td className={LOOK.tdNum}>
                      {formatMetric('num_integer_variables', run.stats?.num_integer_variables)}
                    </td>
                  )}
                  {showCol('num_bool_or') && (
                    <td className={LOOK.tdNum}>
                      {formatMetric(
                        'num_bool_or',
                        run.stats?.constraint_type_breakdown?.['bool_or'] ?? null
                      )}
                    </td>
                  )}
                  {showCol('mp_request_rate') && (
                    <td className={LOOK.tdFigure} title={getMetric('mp_request_rate').description}>
                      {formatMetric('mp_request_rate', pickStat(run.stats, 'mp_request_rate'))}
                    </td>
                  )}
                  {showCol('mp_camper_rate') && (
                    <td className={LOOK.tdFigure} title={getMetric('mp_camper_rate').description}>
                      {formatMetric('mp_camper_rate', pickStat(run.stats, 'mp_camper_rate'))}
                    </td>
                  )}
                  {showCol('all_request_rate') && (
                    <td className={LOOK.tdFigure} title={getMetric('all_request_rate').description}>
                      {formatMetric('all_request_rate', pickStat(run.stats, 'all_request_rate'))}
                    </td>
                  )}
                  {showCol('all_camper_rate') && (
                    <td className={LOOK.tdFigure} title={getMetric('all_camper_rate').description}>
                      {formatMetric('all_camper_rate', pickStat(run.stats, 'all_camper_rate'))}
                    </td>
                  )}
                  {showCol('satisfied_request_count') && (
                    <td
                      className={LOOK.tdFigure}
                      title={getMetric('satisfied_request_count').description}
                    >
                      {formatMetric(
                        'satisfied_request_count',
                        pickStat(run.stats, 'satisfied_request_count')
                      )}
                    </td>
                  )}
                  {showCol('total_requests') && (
                    <td className={LOOK.tdFigure} title={getMetric('total_requests').description}>
                      {formatMetric('total_requests', pickStat(run.stats, 'total_requests'))}
                    </td>
                  )}
                  {showCol('impossible_requests') && (
                    <td
                      className={LOOK.tdFigure}
                      title={getMetric('impossible_requests').description}
                    >
                      {formatMetric(
                        'impossible_requests',
                        pickStat(run.stats, 'impossible_requests')
                      )}
                    </td>
                  )}
                  {showCol('affected_campers') && (
                    <td className={LOOK.tdFigure} title={getMetric('affected_campers').description}>
                      {formatMetric('affected_campers', pickStat(run.stats, 'affected_campers'))}
                    </td>
                  )}
                  {showCol('total_persons') && (
                    <td className={LOOK.tdFigure} title={getMetric('total_persons').description}>
                      {formatMetric('total_persons', pickStat(run.stats, 'total_persons'))}
                    </td>
                  )}
                  {showCol('total_bunks') && (
                    <td className={LOOK.tdFigure} title={getMetric('total_bunks').description}>
                      {formatMetric('total_bunks', pickStat(run.stats, 'total_bunks'))}
                    </td>
                  )}
                  {showCol('num_workers') && (
                    <td className={LOOK.tdFigure} title={getMetric('num_workers').description}>
                      {formatMetric('num_workers', pickStat(run.stats, 'num_workers'))}
                    </td>
                  )}
                  {showCol('assignments_changed') && (
                    <td
                      className={LOOK.tdFigure}
                      title={getMetric('assignments_changed').description}
                    >
                      {formatMetric(
                        'assignments_changed',
                        pickStat(run.stats, 'assignments_changed')
                      )}
                    </td>
                  )}
                  {showCol('new_assignments') && (
                    <td className={LOOK.tdFigure} title={getMetric('new_assignments').description}>
                      {formatMetric('new_assignments', pickStat(run.stats, 'new_assignments'))}
                    </td>
                  )}
                  {showCol('objective_value') && (
                    <td className={LOOK.tdFigure} title={getMetric('objective_value').description}>
                      {formatMetric('objective_value', pickStat(run.stats, 'objective_value'))}
                    </td>
                  )}
                  {/* Tier 2 plateau metrics (Stream 2, Phase 2) */}
                  {showCol('lp_root_gap') && (
                    <td className={LOOK.tdFigure} title={getMetric('lp_root_gap').description}>
                      {formatMetric('lp_root_gap', pickStat(run.stats, 'lp_root_gap'))}
                    </td>
                  )}
                  {showCol('bound_gain_after_plateau') && (
                    <td
                      className={LOOK.tdFigure}
                      title={getMetric('bound_gain_after_plateau').description}
                    >
                      {formatMetric(
                        'bound_gain_after_plateau',
                        pickStat(run.stats, 'bound_gain_after_plateau')
                      )}
                    </td>
                  )}
                  {showCol('objective_plateau_time') && (
                    <td
                      className={LOOK.tdFigure}
                      title={getMetric('objective_plateau_time').description}
                    >
                      {formatMetric(
                        'objective_plateau_time',
                        pickStat(run.stats, 'objective_plateau_time')
                      )}
                    </td>
                  )}
                  {showCol('time_to_first_solution') && (
                    <td
                      className={LOOK.tdFigure}
                      title={getMetric('time_to_first_solution').description}
                    >
                      {formatMetric(
                        'time_to_first_solution',
                        pickStat(run.stats, 'time_to_first_solution')
                      )}
                    </td>
                  )}
                  {showCol('presolve_compression_ratio') && (
                    <td
                      className={LOOK.tdFigure}
                      title={getMetric('presolve_compression_ratio').description}
                    >
                      {formatMetric(
                        'presolve_compression_ratio',
                        pickStat(run.stats, 'presolve_compression_ratio')
                      )}
                    </td>
                  )}
                  {showCol('sha') && (
                    <td className={LOOK.td} onClick={(e) => e.stopPropagation()}>
                      {sha ? (
                        <a
                          className="text-xs text-blue-600 hover:underline"
                          href={`${REPO_URL}/commit/${sha}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {sha.slice(0, 7)} ↗
                        </a>
                      ) : (
                        '—'
                      )}
                    </td>
                  )}
                  {showCol('sweep') && (
                    <td className={LOOK.td}>
                      {run.details?.sweep_id ? (
                        <Chip shape="pill" tone="purple">
                          <Zap className="h-3 w-3" />{' '}
                          {run.details.sweep_label ?? run.details.sweep_id.slice(0, 8)}
                        </Chip>
                      ) : (
                        <span className="text-xs text-gray-400">— manual</span>
                      )}
                    </td>
                  )}
                </tr>
              </Fragment>
            )
          })}
        </tbody>
      </table>
      {/* Footer: legend + Load more */}
      <div className={LOOK.footer}>
        <span>
          Showing {runs.length} of {totalItems ?? runs.length} runs &nbsp;·&nbsp;
          <Chip shape="pill" tone="amber">
            <Zap className="h-3 w-3" /> label
          </Chip>{' '}
          = part of a multi-budget sweep · &quot;manual&quot; = single ad-hoc run
        </span>
        {hasNextPage && fetchNextPage && (
          <button onClick={fetchNextPage} className={BUTTON_LOOK.grayTextSolverRuns} type="button">
            Load more
          </button>
        )}
      </div>
    </div>
  )
}
