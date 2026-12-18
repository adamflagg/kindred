import { useEffect, useRef, useState } from 'react'

import type { SolverRunsFilters } from '../../../utils/queryKeys'
import { MenuPanel } from '../../../kit/MenuPanel'

import {
  ALL_COLUMNS,
  ALL_COLUMNS_KEYS,
  COMPACT_COLUMNS,
  DEFAULT_VISIBLE_COLUMNS,
} from './solverColumns'
import { NativeSelect } from '../../../kit/NativeSelect'
import { ToolbarRow } from '../../../kit/ToolbarParts'
import { Checkbox } from '../../../kit/Checkbox'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

export interface SolverFiltersBarSession {
  cm_id: number
  name: string
  year?: number
}

export interface SolverFiltersBarSweep {
  id: string
  label?: string | null
  count?: number
}

type DateRange = '7d' | '30d' | 'all'

interface SolverFiltersBarProps {
  filters: SolverRunsFilters
  onFiltersChange: (next: SolverRunsFilters) => void
  visibleColumns: string[]
  onColumnsChange: (next: string[]) => void
  /**
   * Real session list — cm_ids match `solver_runs.session_id`. Without this,
   * the filter dropdown can't resolve to actual run rows.
   */
  sessions: SolverFiltersBarSession[]
  /** Distinct sweeps present in the current run set, for the sweep dropdown. */
  availableSweeps?: SolverFiltersBarSweep[]
  onExport: () => void
}

const MANUAL_SENTINEL = '__manual__'

function dateRangeToSince(range: DateRange): string | undefined {
  if (range === 'all') return undefined
  const ms = range === '7d' ? 7 : 30
  return new Date(Date.now() - ms * 24 * 60 * 60 * 1000).toISOString()
}

function currentDateRange(filters: SolverRunsFilters): DateRange {
  if (!filters.since) return 'all'
  const ageMs = Date.now() - new Date(filters.since).getTime()
  // 14 days = midpoint between 7 and 30 — picks the closer label for stale state.
  return ageMs <= 14 * 24 * 60 * 60 * 1000 ? '7d' : '30d'
}

function currentSweepValue(filters: SolverRunsFilters): string {
  if (filters.manualOnly) return MANUAL_SENTINEL
  return filters.sweepId ?? ''
}

export function SolverFiltersBar({
  filters,
  onFiltersChange,
  visibleColumns,
  onColumnsChange,
  sessions,
  availableSweeps = [],
  onExport,
}: SolverFiltersBarProps) {
  const [showPicker, setShowPicker] = useState(false)
  const pickerWrapperRef = useRef<HTMLDivElement | null>(null)
  const groups = Array.from(new Set(ALL_COLUMNS.map((c) => c.group)))

  useEffect(() => {
    if (!showPicker) return
    const handleMouseDown = (e: MouseEvent) => {
      const wrapper = pickerWrapperRef.current
      if (wrapper && e.target instanceof Node && !wrapper.contains(e.target)) {
        setShowPicker(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPicker(false)
    }
    window.addEventListener('mousedown', handleMouseDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('mousedown', handleMouseDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [showPicker])

  const toggleColumn = (key: string) =>
    onColumnsChange(
      visibleColumns.includes(key)
        ? visibleColumns.filter((k) => k !== key)
        : [...visibleColumns, key]
    )

  return (
    <ToolbarRow variant="solverFilters">
      <NativeSelect
        look="solverFilter"
        aria-label="Filter by session"
        value={filters.sessionId ?? ''}
        onChange={(e) => {
          const next: SolverRunsFilters = { ...filters }
          if (e.target.value) {
            next.sessionId = Number(e.target.value)
          } else {
            delete next.sessionId
          }
          onFiltersChange(next)
        }}
      >
        <option value="">All sessions</option>
        {sessions.map((s) => (
          <option key={s.cm_id} value={s.cm_id}>
            {s.name}
            {s.year ? ` — ${s.year}` : ''}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect
        look="solverFilter"
        aria-label="Filter by source"
        value={filters.sourceKind ?? ''}
        onChange={(e) => {
          const next: SolverRunsFilters = { ...filters }
          const v = e.target.value
          if (v === 'production' || v === 'scenario') {
            next.sourceKind = v
          } else {
            delete next.sourceKind
          }
          onFiltersChange(next)
        }}
      >
        <option value="">All sources</option>
        <option value="production">CM only</option>
        <option value="scenario">Scenarios only</option>
      </NativeSelect>
      <NativeSelect
        look="solverFilter"
        aria-label="Filter by sweep"
        value={currentSweepValue(filters)}
        onChange={(e) => {
          const next: SolverRunsFilters = { ...filters }
          const v = e.target.value
          delete next.sweepId
          delete next.manualOnly
          if (v === MANUAL_SENTINEL) {
            next.manualOnly = true
          } else if (v) {
            next.sweepId = v
          }
          onFiltersChange(next)
        }}
      >
        <option value="">All sweeps</option>
        <option value={MANUAL_SENTINEL}>Manual runs only</option>
        {availableSweeps.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label ?? `Sweep ${s.id.slice(0, 8)}`}
            {s.count !== undefined ? ` (${s.count})` : ''}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect
        look="solverFilter"
        aria-label="Filter by date"
        value={currentDateRange(filters)}
        onChange={(e) => {
          const range = e.target.value as DateRange
          const next: SolverRunsFilters = { ...filters }
          const since = dateRangeToSince(range)
          if (since) {
            next.since = since
          } else {
            delete next.since
          }
          onFiltersChange(next)
        }}
      >
        <option value="7d">Last 7 days</option>
        <option value="30d">Last 30 days</option>
        <option value="all">All time</option>
      </NativeSelect>
      <label className="flex items-center gap-1.5 text-gray-600">
        <Checkbox
          checked={filters.hideFailed ?? false}
          onChange={(e) => onFiltersChange({ ...filters, hideFailed: e.target.checked })}
        />
        Hide failed
      </label>
      <div ref={pickerWrapperRef} className="relative ml-auto flex items-center gap-2">
        <button
          type="button"
          onClick={() => setShowPicker((v) => !v)}
          className="rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700 hover:text-gray-900"
        >
          ⚙ Columns ({visibleColumns.length}/{ALL_COLUMNS.length})
        </button>
        <button
          type="button"
          onClick={onExport}
          className="rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700 hover:text-gray-900"
        >
          ⤓ Export JSON
        </button>
        {showPicker ? (
          <MenuPanel variant="solver-columns">
            <div className="mb-2 text-xs font-semibold">Configure columns</div>
            <div className="mb-3 flex gap-1.5">
              <button
                onClick={() => onColumnsChange(COMPACT_COLUMNS)}
                className="rounded bg-gray-100 px-2 py-1 text-xs hover:bg-gray-200"
              >
                Compact
              </button>
              <button
                onClick={() => onColumnsChange(DEFAULT_VISIBLE_COLUMNS)}
                className={BUTTON_LOOK.forestXs}
              >
                Default
              </button>
              <button
                onClick={() => onColumnsChange(ALL_COLUMNS_KEYS)}
                className="rounded bg-gray-100 px-2 py-1 text-xs hover:bg-gray-200"
              >
                All
              </button>
            </div>
            <div className="space-y-3">
              {groups.map((group) => (
                <div key={group}>
                  <div className="mb-1 text-[10px] font-semibold tracking-wide text-gray-500 uppercase">
                    {group}
                  </div>
                  {ALL_COLUMNS.filter((c) => c.group === group).map((c) => (
                    <label key={c.key} className="flex items-center gap-2 py-0.5 text-xs">
                      <Checkbox
                        checked={visibleColumns.includes(c.key)}
                        onChange={() => toggleColumn(c.key)}
                      />
                      {c.label}
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </MenuPanel>
        ) : null}
      </div>
    </ToolbarRow>
  )
}
