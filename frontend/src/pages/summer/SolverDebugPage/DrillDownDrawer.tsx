import { Check, Copy, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'

import { REPO_URL } from '../../../constants/repo'
import { Chip } from '../../../kit/Chip'
import { copyText } from '../../../utils/copyText'

import { BoundTrajectoryChart } from './BoundTrajectoryChart'
import { buildRunSummary, hasNonEmptyBuckets } from './buildRunSummary'
import { formatMetric, METRIC_REGISTRY_BY_GROUP, type MetricGroup } from './metricRegistry'
import { pickStat } from './pickStat'
import { buildRunTitle } from './runTitle'

import type { SolverRun } from '../../../hooks/useSolverRuns'
import type { RequestBucket } from '../../../types/satisfaction'
import { AsideDrawer } from '../../../kit/AsideDrawer'
import { Card } from '../../../kit/CardSurface'
import { DisclosureDetails } from '../../../kit/Disclosure'
import {
  KIT_BODY,
  KIT_BTN2,
  KIT_CARD_HEADING,
  KIT_GLYPH_BTN,
  KIT_LINK_SM,
  KIT_PANEL_HEAD,
  KIT_WARN_LINE,
} from '../../../kit/tokens'

const GROUP_LABELS: Record<MetricGroup, string> = {
  outcome_requests: 'Outcome (requests)',
  outcome_campers: 'Outcome (campers)',
  size: 'Size',
  timing: 'Timing',
  quality: 'Quality',
  churn: 'Churn',
  search: 'Search',
  model: 'Model',
  context: 'Context',
}

const BUCKET_ORDER: RequestBucket[] = ['material_parent', 'immaterial_parent', 'staff']

const GROUP_ORDER: MetricGroup[] = [
  'outcome_requests',
  'outcome_campers',
  'size',
  'timing',
  'quality',
  'churn',
  'search',
  'model',
]

interface Props {
  run: SolverRun | null
  onClose: () => void
}

export function DrillDownDrawer({ run, onClose }: Props) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)
  const titleId = useId()

  // Escape listener — re-binds whenever the onClose callback changes so it
  // always closes the *current* drawer. Cheap; no focus side effects.
  useEffect(() => {
    if (!run) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [run, onClose])

  // Focus management — fires only when the drawer opens/closes for a new run,
  // not when the parent re-renders (e.g. every 5 s during polling). Splitting
  // this out of the Escape effect prevents stealing focus from elements the
  // user has tabbed to inside the drawer.
  useEffect(() => {
    if (!run) return
    const previouslyFocused = document.activeElement as HTMLElement | null
    closeBtnRef.current?.focus()
    return () => previouslyFocused?.focus()
  }, [run])

  if (!run) return null
  const s = run.stats ?? {}
  const d = run.details ?? {}

  return (
    <AsideDrawer titleId={titleId} onClose={onClose}>
      <div className="border-border flex items-center justify-between border-b p-4">
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className={`${KIT_CARD_HEADING} truncate`}>
            {buildRunTitle(run)}
          </h3>
          <div className="text-muted-foreground font-mono text-[11px]">{run.run_id}</div>
        </div>
        <div className="flex items-center gap-2">
          <CopyJsonButton run={run} />
          <button ref={closeBtnRef} onClick={onClose} aria-label="Close" className={KIT_GLYPH_BTN}>
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="space-y-5 p-5">
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <span className="text-muted-foreground">Source:</span>{' '}
            <span className="font-medium">{d.source_label ?? '—'}</span>
          </div>
          <div>
            <span className="text-muted-foreground">Status:</span>{' '}
            <span className="font-medium">{s.status}</span>
          </div>
          {d.git_sha ? (
            <div className="col-span-2">
              <span className="text-muted-foreground">Git SHA:</span>{' '}
              <code className="text-xs">{d.git_sha}</code>{' '}
              <a
                className={KIT_LINK_SM}
                href={`${REPO_URL}/commit/${d.git_sha}`}
                target="_blank"
                rel="noreferrer"
              >
                view commit ↗
              </a>
            </div>
          ) : null}
          {d.sweep_label ? (
            <div className="col-span-2">
              <span className="text-muted-foreground">Sweep label:</span>{' '}
              <span className="font-medium">{d.sweep_label}</span>
            </div>
          ) : null}
        </div>

        {s.last_year_unread && (
          <p className={`${KIT_WARN_LINE} ${KIT_BODY} px-3 py-2`}>
            Couldn&apos;t load last year&apos;s cabins, so some campers may have moved down a cabin
            level.
          </p>
        )}

        <div className="grid grid-cols-2 gap-4">
          {GROUP_ORDER.map((group) => {
            const metas = METRIC_REGISTRY_BY_GROUP[group]
            if (metas.length === 0) return null
            return (
              <StatCard
                key={group}
                title={GROUP_LABELS[group]}
                rows={metas.map((meta) => [
                  meta.label,
                  formatMetric(meta.key, pickStat(s, meta.key)),
                ])}
              />
            )
          })}
        </div>

        {s.solution_info ? (
          <div className="mt-4">
            <div className={`${KIT_PANEL_HEAD} mb-2`}>Solution strategy</div>
            <div
              className="bg-muted text-foreground rounded-lg px-3 py-2 font-mono text-xs"
              title={s.solution_info}
            >
              {s.solution_info}
            </div>
          </div>
        ) : null}

        {s.objective_trajectory?.length || s.bound_trajectory?.length ? (
          <div className="mt-4">
            <div className={`${KIT_PANEL_HEAD} mb-2`}>
              Best-bound trajectory
              {s.bound_trajectory_truncated || s.objective_trajectory_truncated
                ? ' (truncated)'
                : ''}
            </div>
            <BoundTrajectoryChart
              objectiveTrajectory={s.objective_trajectory ?? []}
              boundTrajectory={s.bound_trajectory ?? []}
            />
          </div>
        ) : null}

        {s.constraint_type_breakdown ? (
          <div>
            <div className={`${KIT_PANEL_HEAD} mb-2`}>Constraint type breakdown</div>
            <div className="flex flex-wrap gap-2 text-sm">
              {Object.entries(s.constraint_type_breakdown).map(([type, count]) => (
                <Chip key={type} shape="pill" tone="sky">
                  {type}: {count.toLocaleString()}
                </Chip>
              ))}
            </div>
          </div>
        ) : null}

        {s.soft_constraints_by_module && Object.keys(s.soft_constraints_by_module).length > 0 ? (
          <div>
            <div className={`${KIT_PANEL_HEAD} mb-2`}>Soft constraint terms by module</div>
            <div className="flex flex-wrap gap-2 text-sm">
              {Object.entries(s.soft_constraints_by_module).map(([mod, count]) => (
                <Chip key={mod} shape="pill" tone="amber">
                  {mod}: {count.toLocaleString()}
                </Chip>
              ))}
            </div>
          </div>
        ) : null}

        {s.soft_constraint_penalty_by_module &&
        Object.keys(s.soft_constraint_penalty_by_module).length > 0 ? (
          <div>
            <div className={`${KIT_PANEL_HEAD} mb-2`}>Soft constraint penalty by module</div>
            <div className="flex flex-wrap gap-2 text-sm">
              {Object.entries(s.soft_constraint_penalty_by_module).map(([mod, total]) => (
                <Chip key={mod} shape="pill" tone="red">
                  {mod}: {total.toLocaleString()}
                </Chip>
              ))}
            </div>
          </div>
        ) : null}

        {s.request_density_histogram_by_bucket &&
        hasNonEmptyBuckets(s.request_density_histogram_by_bucket) ? (
          <div>
            <div className={`${KIT_PANEL_HEAD} mb-2`}>Request density by bucket</div>
            <div className="space-y-1">
              {BUCKET_ORDER.map((bucket) => {
                const hist = s.request_density_histogram_by_bucket?.[bucket] ?? {}
                const entries = Object.entries(hist).sort(([a], [b]) => Number(a) - Number(b))
                return (
                  <div key={bucket} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-muted-foreground w-40 shrink-0 text-xs">{bucket}</span>
                    {entries.length === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      entries.map(([count, campers]) => (
                        <Chip key={count} shape="pill" tone="ok">
                          {count}× requests: {campers.toLocaleString()}
                        </Chip>
                      ))
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        ) : null}

        {s.request_validation?.impossible_by_reason &&
        hasNonEmptyBuckets(s.request_validation.impossible_by_reason) ? (
          <div>
            <div className={`${KIT_PANEL_HEAD} mb-2`}>Impossible requests by bucket</div>
            <div className="space-y-1">
              {BUCKET_ORDER.map((bucket) => {
                const reasons = s.request_validation?.impossible_by_reason?.[bucket] ?? {}
                const entries = Object.entries(reasons)
                return (
                  <div key={bucket} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-muted-foreground w-40 shrink-0 text-xs">{bucket}</span>
                    {entries.length === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      entries.map(([reason, count]) => (
                        <Chip key={reason} shape="pill" tone="red">
                          {reason}: {count.toLocaleString()}
                        </Chip>
                      ))
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        ) : null}

        {d.config_snapshot ? (
          <DisclosureDetails
            variant="plain"
            summary={
              <>Config snapshot at run time ({Object.keys(d.config_snapshot).length} keys)</>
            }
          >
            <pre className="text-foreground overflow-x-auto px-4 pb-4 text-xs">
              {JSON.stringify(d.config_snapshot, null, 2)}
            </pre>
          </DisclosureDetails>
        ) : null}
      </div>
    </AsideDrawer>
  )
}

function CopyJsonButton({ run }: { run: SolverRun }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const onClick = async () => {
    const payload = JSON.stringify(buildRunSummary(run), null, 2)
    const ok = await copyText(payload)
    if (!ok) return
    setCopied(true)
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), 1500)
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={copied ? 'Copied!' : 'Copy JSON'}
      className={KIT_BTN2}
    >
      {copied ? (
        <>
          <Check className="text-forest-700 dark:text-forest-300 h-3.5 w-3.5" />
          Copied!
        </>
      ) : (
        <>
          <Copy className="h-3.5 w-3.5" />
          Copy JSON
        </>
      )}
    </button>
  )
}

function StatCard({ title, rows }: { title: string; rows: Array<[string, string]> }) {
  return (
    <Card surface="flat" className="px-3 py-2.5">
      <div className={`${KIT_PANEL_HEAD} mb-2`}>{title}</div>
      <div className="space-y-1.5 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between">
            <span className="text-muted-foreground">{label}</span>
            <span className="font-medium">{value}</span>
          </div>
        ))}
      </div>
    </Card>
  )
}
