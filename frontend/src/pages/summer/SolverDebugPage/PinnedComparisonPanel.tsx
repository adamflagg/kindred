import { Check, Copy, X } from 'lucide-react'
import React, { useEffect, useRef, useState } from 'react'

import { Chip } from '../../../kit/Chip'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { copyText } from '../../../utils/copyText'

import { buildComparisonSummary, type DeltaDirection } from './buildComparisonSummary'
import { COMPARABLE_METRICS, formatMetric, getMetric, type MetricGroup } from './metricRegistry'
import { PIN_DOT } from './pinDots'
import { pickStat } from './pickStat'

import type { SolverRun } from '../../../hooks/useSolverRuns'
import { KIT_BTN2, KIT_CARD_HEADING } from '../../../kit/tokens'

const LOOK = TABLE_LOOK.grid

/** A row worth a second look; its cells are opaque, so the tint goes on them. */
const HIGHLIGHT_ROW = '[&>td]:bg-yellow-50 dark:[&>td]:bg-yellow-950'

interface Props {
  runA: SolverRun | null
  runB: SolverRun | null
  onClear: () => void
}

const DIRECTION_CLASS: Record<DeltaDirection, string> = {
  improved: 'text-forest-700 dark:text-forest-300 font-semibold',
  regressed: 'text-red-700 dark:text-red-400 font-semibold',
  context: 'text-muted-foreground font-semibold',
  unchanged: 'text-muted-foreground',
  missing: 'text-muted-foreground',
}

function shouldHighlight(
  meta: ReturnType<typeof getMetric>,
  runA: SolverRun,
  runB: SolverRun
): boolean {
  if (!meta.highlight) return false
  if (meta.highlight.mode === 'on-delta') {
    return pickStat(runA.stats, meta.key) !== pickStat(runB.stats, meta.key)
  }
  // diverges-from: remaining union branch
  const fromKey = meta.highlight.from
  return (
    pickStat(runA.stats, meta.key) !== pickStat(runA.stats, fromKey) ||
    pickStat(runB.stats, meta.key) !== pickStat(runB.stats, fromKey)
  )
}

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

const GROUP_ORDER: MetricGroup[] = [
  'outcome_requests',
  'outcome_campers',
  'quality',
  'churn',
  'timing',
  'size',
  'search',
  'model',
]

export function PinnedComparisonPanel({ runA, runB, onClear }: Props) {
  if (!runA || !runB) return null

  const aCount = runA.details?.session_attendee_count
  const bCount = runB.details?.session_attendee_count
  const drift = aCount !== undefined && bCount !== undefined && aCount !== bCount

  const summary = buildComparisonSummary(runA, runB)

  // Group metrics by their `group` field, preserving COMPARABLE_METRICS order within each group
  const byGroup: Record<MetricGroup, string[]> = {
    outcome_requests: [],
    outcome_campers: [],
    size: [],
    timing: [],
    quality: [],
    churn: [],
    search: [],
    model: [],
    context: [],
  }
  for (const key of COMPARABLE_METRICS) {
    byGroup[getMetric(key).group].push(key)
  }

  return (
    <div className={LOOK.frame}>
      <div className="flex items-center gap-3 px-3 py-2">
        <span className={KIT_CARD_HEADING}>📌 Comparing 2 pinned runs</span>
        {drift ? (
          <Chip shape="r-2x0.5-xs+border" tone="amber-50.amber-700.b-amber-200.nodark">
            ⚠ attendee count differs ({aCount} vs {bCount}) — comparisons may not be
            apples-to-apples
          </Chip>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <CopyComparisonJsonButton runA={runA} runB={runB} />
          <button type="button" onClick={onClear} aria-label="Clear pins" className={KIT_BTN2}>
            <X className="h-3.5 w-3.5" />
            Clear pins
          </button>
        </div>
      </div>
      <table className={LOOK.table}>
        <thead className="[&_th]:border-t">
          <tr>
            <th className={LOOK.th}>Metric</th>
            <th className={LOOK.thNum}>
              <span className={`mr-1 inline-block h-2 w-2 rounded-full ${PIN_DOT.A}`} />
              Run A · {runA.details?.git_sha?.slice(0, 7) ?? '—'}
            </th>
            <th className={LOOK.thNum}>
              <span className={`mr-1 inline-block h-2 w-2 rounded-full ${PIN_DOT.B}`} />
              Run B · {runB.details?.git_sha?.slice(0, 7) ?? '—'}
            </th>
            <th className={LOOK.thNum}>Δ</th>
          </tr>
        </thead>
        <tbody>
          {GROUP_ORDER.map((group) => {
            const keys = byGroup[group]
            if (keys.length === 0) return null
            return (
              <React.Fragment key={group}>
                <tr>
                  <td colSpan={4} className={LOOK.groupCell}>
                    {GROUP_LABELS[group]}
                  </td>
                </tr>
                {keys.map((key) => {
                  const meta = getMetric(key)
                  const delta = summary.deltas[key]
                  const va = pickStat(runA.stats, key)
                  const vb = pickStat(runB.stats, key)
                  const isChild = meta.parent != null
                  const rowBg = shouldHighlight(meta, runA, runB) ? HIGHLIGHT_ROW : ''
                  const directionClass = delta
                    ? DIRECTION_CLASS[delta.direction]
                    : DIRECTION_CLASS['missing']
                  return (
                    <tr key={key} className={rowBg}>
                      <td
                        className={`${LOOK.td} ${isChild ? 'pl-10' : ''} ${meta.description ? 'cursor-help' : ''}`}
                        title={meta.description || undefined}
                      >
                        {meta.label}
                      </td>
                      <td className={LOOK.tdNum}>{formatMetric(key, va)}</td>
                      <td className={LOOK.tdNum}>{formatMetric(key, vb)}</td>
                      <td className={`${LOOK.tdNum} ${directionClass}`}>
                        {delta?.delta_formatted ?? '—'}
                      </td>
                    </tr>
                  )
                })}
              </React.Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function CopyComparisonJsonButton({ runA, runB }: { runA: SolverRun; runB: SolverRun }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const onClick = async () => {
    const payload = JSON.stringify(buildComparisonSummary(runA, runB), null, 2)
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
