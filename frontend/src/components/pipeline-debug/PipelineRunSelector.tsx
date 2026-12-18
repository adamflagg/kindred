/**
 * PipelineRunSelector - Dropdown to select pipeline debug runs with metadata display.
 *
 * Shows a dropdown of recent runs with: timestamp, session, source_fields,
 * trace count, status breakdown (resolved/pending/declined), pinned status.
 * Pin toggle button for the selected run.
 */

import { Pin, PinOff } from 'lucide-react'
import type { PipelineRun } from './types'
import { Chip } from '../../kit/Chip'
import { Spinner } from '../../kit/States'
import { NativeSelect } from '../../kit/NativeSelect'
import { Card } from '../../kit/CardSurface'

interface PipelineRunSelectorProps {
  runs: PipelineRun[]
  selectedRunId: string | null
  onSelectRun: (runId: string | null) => void
  onTogglePin: (runId: string) => void
  isPinning: boolean
}

/** Format an ISO date string for display in the run list. */
function formatRunDate(isoDate: string): string {
  try {
    const d = new Date(isoDate)
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return isoDate
  }
}

export function PipelineRunSelector({
  runs,
  selectedRunId,
  onSelectRun,
  onTogglePin,
  isPinning,
}: PipelineRunSelectorProps) {
  const selectedRun = runs.find((r) => r.run_id === selectedRunId)

  if (runs.length === 0) {
    return (
      <div className="card-lodge bg-parchment-100/30 dark:bg-bark-900/20 p-4 text-center">
        <p className="text-muted-foreground text-sm">
          No pipeline runs found. Process requests with trace collection enabled to generate runs.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {/* Dropdown + Pin button row */}
      <div className="flex items-center gap-2">
        <NativeSelect
          look="runSelect"
          role="combobox"
          value={selectedRunId ?? ''}
          onChange={(e) => onSelectRun(e.target.value || null)}
          className="flex-1"
        >
          <option value="">Select a run...</option>
          {runs.map((run) => (
            <option key={run.run_id} value={run.run_id}>
              {formatRunDate(run.created)} — Session: {run.session} — {run.trace_count} traces
              {run.pinned ? ' (pinned)' : ''}
            </option>
          ))}
        </NativeSelect>

        {selectedRun && (
          <button
            onClick={() => onTogglePin(selectedRun.run_id)}
            disabled={isPinning}
            aria-label={selectedRun.pinned ? 'Unpin this run' : 'Pin this run'}
            className={`flex-shrink-0 rounded-lg p-2 transition-all duration-200 ${
              selectedRun.pinned
                ? 'bg-amber-100 text-amber-700 hover:bg-amber-200 dark:bg-amber-900/40 dark:text-amber-400 dark:hover:bg-amber-900/60'
                : 'bg-bark-100 text-bark-500 hover:bg-bark-200 dark:bg-bark-700 dark:text-bark-400 dark:hover:bg-bark-600'
            } disabled:opacity-50`}
          >
            {isPinning ? (
              <Spinner size="4" />
            ) : selectedRun.pinned ? (
              <PinOff className="h-4 w-4" />
            ) : (
              <Pin className="h-4 w-4" />
            )}
          </button>
        )}
      </div>

      {/* Metadata panel for selected run */}
      {selectedRun && (
        <Card tint="parchment" pad="3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            {/* Status breakdown */}
            <div
              className="flex items-center gap-2"
              title="Per-trace counts (one per original request). Table below shows per-intent rows — a single trace may produce multiple intents."
            >
              <Chip
                shape="md-2x0.5-xs-sb+f+gap-1"
                tone="emerald-100.emerald-700.d-emerald-900_40.emerald-400"
                title="Resolved traces"
              >
                {selectedRun.status_breakdown.resolved}
              </Chip>
              <Chip
                shape="md-2x0.5-xs-sb+f+gap-1"
                tone="amber-100.amber-700.d-amber-900_40.amber-400"
                title="Pending traces"
              >
                {selectedRun.status_breakdown.pending}
              </Chip>
              <Chip
                shape="md-2x0.5-xs-sb+f+gap-1"
                tone="rose-100.rose-700.d-rose-900_40.rose-400"
                title="Declined traces"
              >
                {selectedRun.status_breakdown.declined}
              </Chip>
              {selectedRun.status_breakdown.skipped > 0 && (
                <Chip
                  shape="md-2x0.5-xs-sb+f+gap-1"
                  tone="bark-100.bark-600.d-bark-700.bark-300"
                  title="Skipped traces (no preference, not enrolled, etc.)"
                >
                  {selectedRun.status_breakdown.skipped}
                </Chip>
              )}
            </div>

            {/* Source fields */}
            <div className="flex items-center gap-1.5">
              <span className="text-muted-foreground text-xs">Fields:</span>
              {selectedRun.source_fields.map((field) => (
                <Chip key={field} shape="r-1.5x0.5-xs" tone="bark-100.bark-600.d-bark-700.bark-300">
                  {field}
                </Chip>
              ))}
            </div>

            {/* Force indicator */}
            {selectedRun.force && (
              <Chip shape="md-2x0.5-xs-sb" tone="rose-100.rose-700.d-rose-900_40.rose-400">
                Force
              </Chip>
            )}

            {/* Limit indicator */}
            {selectedRun.limit_param > 0 && (
              <span className="text-muted-foreground text-xs">
                Limit: {selectedRun.limit_param}
              </span>
            )}
          </div>
        </Card>
      )}
    </div>
  )
}
