/**
 * PipelineRunSelector - Dropdown to select pipeline debug runs with metadata display.
 *
 * Shows a dropdown of recent runs with: timestamp, session, source_fields,
 * trace count, status breakdown (resolved/pending/declined), pinned status.
 * Pin toggle button for the selected run.
 */

import { formatDateLook } from '../../kit/dateFormats'
import { Pin, PinOff } from 'lucide-react'
import type { PipelineRun } from './types'
import { Chip } from '../../kit/Chip'
import { EmptyPanel, Spinner } from '../../kit/States'
import { NativeSelect } from '../../kit/NativeSelect'
import { Card } from '../../kit/CardSurface'
import { BUTTON_LOOK } from '../../kit/buttonLooks'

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
    return formatDateLook(d, 'usMonthDayTime')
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
      <EmptyPanel
        variant="debugRuns"
        title="No pipeline runs found. Process requests with trace collection enabled to generate runs."
      />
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
            className={`${selectedRun.pinned ? BUTTON_LOOK.pinOn : BUTTON_LOOK.pinOff} flex-shrink-0`}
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
              <Chip shape="pill" tone="ok" title="Resolved traces">
                {selectedRun.status_breakdown.resolved}
              </Chip>
              <Chip shape="pill" tone="amber" title="Pending traces">
                {selectedRun.status_breakdown.pending}
              </Chip>
              <Chip shape="pill" tone="red" title="Declined traces">
                {selectedRun.status_breakdown.declined}
              </Chip>
              {selectedRun.status_breakdown.skipped > 0 && (
                <Chip
                  shape="pill"
                  tone="stone"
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
                <Chip key={field} shape="pill" tone="stone">
                  {field}
                </Chip>
              ))}
            </div>

            {/* Force indicator */}
            {selectedRun.force && (
              <Chip shape="pill" tone="red">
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
