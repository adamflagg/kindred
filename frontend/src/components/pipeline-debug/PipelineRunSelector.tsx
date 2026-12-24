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
import { Picker } from '../../kit/Picker'
import { KIT_FLABEL, KIT_GLYPH_BTN, KIT_GLYPH_BTN_ON } from '../../kit/tokens'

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
        <span className={KIT_FLABEL}>Run</span>
        <Picker
          label="Pipeline run"
          value={selectedRunId ?? ''}
          options={[
            { value: '', label: 'Select a run...' },
            ...runs.map((run) => ({
              value: run.run_id,
              label: `${formatRunDate(run.created)} — Session: ${run.session} — ${String(run.trace_count)} traces${run.pinned ? ' (pinned)' : ''}`,
            })),
          ]}
          onChange={(v) => onSelectRun(v || null)}
          size="field"
        />

        {selectedRun && (
          <button
            onClick={() => onTogglePin(selectedRun.run_id)}
            disabled={isPinning}
            aria-label={selectedRun.pinned ? 'Unpin this run' : 'Pin this run'}
            className={selectedRun.pinned ? KIT_GLYPH_BTN_ON : KIT_GLYPH_BTN}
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
            <span className={KIT_FLABEL}>Fields:</span>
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
            <span className={KIT_FLABEL}>Limit: {selectedRun.limit_param}</span>
          )}
        </div>
      )}
    </div>
  )
}
