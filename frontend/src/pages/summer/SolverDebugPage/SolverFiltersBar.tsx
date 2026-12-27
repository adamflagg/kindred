import { useEffect, useRef, useState } from 'react'

import type { SolverRunsFilters } from '../../../utils/queryKeys'
import { MenuPanel } from '../../../kit/MenuPanel'

import {
  ALL_COLUMNS,
  ALL_COLUMNS_KEYS,
  COMPACT_COLUMNS,
  DEFAULT_VISIBLE_COLUMNS,
} from './solverColumns'
import { Picker } from '../../../kit/Picker'
import { Toolbar } from '../../../kit/Toolbar'
import { Checkbox } from '../../../kit/Checkbox'
import {
  KIT_BTN,
  KIT_BTN2,
  KIT_CARD_HEADING,
  KIT_CLABEL,
  KIT_PANEL_HEAD,
} from '../../../kit/tokens'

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

const DATE_RANGES: Array<{ value: DateRange; label: string }> = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'all', label: 'All time' },
]

/** A sweep nobody labelled. */
const sweepName = (id: string) => `Sweep ${id.slice(0, 8)}`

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
    <Toolbar
      left={
        <>
          <Picker
            label="Filter by session"
            value={filters.sessionId ?? ''}
            options={[
              { value: '', label: 'All sessions' },
              ...sessions.map((s) => ({
                value: s.cm_id,
                label: s.year ? `${s.name} — ${String(s.year)}` : s.name,
              })),
            ]}
            onChange={(v: number | '') => {
              const next: SolverRunsFilters = { ...filters }
              if (v) next.sessionId = v
              else delete next.sessionId
              onFiltersChange(next)
            }}
          />
          <Picker
            label="Filter by source"
            value={filters.sourceKind === 'all' ? '' : (filters.sourceKind ?? '')}
            options={[
              { value: '', label: 'All sources' },
              { value: 'production', label: 'CM only' },
              { value: 'scenario', label: 'Scenarios only' },
            ]}
            onChange={(v: '' | 'production' | 'scenario') => {
              const next: SolverRunsFilters = { ...filters }
              if (v) next.sourceKind = v
              else delete next.sourceKind
              onFiltersChange(next)
            }}
          />
          <Picker
            label="Filter by sweep"
            value={currentSweepValue(filters)}
            // The sweeps come from the loaded runs, so a picked one can be missing from the list.
            placeholder={sweepName(filters.sweepId ?? '')}
            options={[
              { value: '', label: 'All sweeps' },
              { value: MANUAL_SENTINEL, label: 'Manual runs only' },
              ...availableSweeps.map((s) => ({
                value: s.id,
                label: `${s.label ?? sweepName(s.id)}${s.count !== undefined ? ` (${String(s.count)})` : ''}`,
              })),
            ]}
            onChange={(v) => {
              const next: SolverRunsFilters = { ...filters }
              delete next.sweepId
              delete next.manualOnly
              if (v === MANUAL_SENTINEL) next.manualOnly = true
              else if (v) next.sweepId = v
              onFiltersChange(next)
            }}
          />
          <Picker
            label="Filter by date"
            value={currentDateRange(filters)}
            options={DATE_RANGES}
            onChange={(range) => {
              const next: SolverRunsFilters = { ...filters }
              const since = dateRangeToSince(range)
              if (since) next.since = since
              else delete next.since
              onFiltersChange(next)
            }}
          />
          <label className={`${KIT_CLABEL} flex items-center gap-1.5 whitespace-nowrap`}>
            <Checkbox
              checked={filters.hideFailed ?? false}
              onChange={(e) => onFiltersChange({ ...filters, hideFailed: e.target.checked })}
            />
            Hide failed
          </label>
        </>
      }
      right={
        <div ref={pickerWrapperRef} className="relative flex items-center gap-2">
          <button type="button" onClick={() => setShowPicker((v) => !v)} className={KIT_BTN2}>
            ⚙ Columns ({visibleColumns.length}/{ALL_COLUMNS.length})
          </button>
          <button type="button" onClick={onExport} className={KIT_BTN2}>
            ⤓ Export JSON
          </button>
          {showPicker ? (
            <MenuPanel variant="solver-columns">
              <div className={`${KIT_CARD_HEADING} mb-2`}>Configure columns</div>
              <div className="mb-3 flex gap-1.5">
                <button onClick={() => onColumnsChange(COMPACT_COLUMNS)} className={KIT_BTN2}>
                  Compact
                </button>
                <button
                  onClick={() => onColumnsChange(DEFAULT_VISIBLE_COLUMNS)}
                  className={KIT_BTN}
                >
                  Default
                </button>
                <button onClick={() => onColumnsChange(ALL_COLUMNS_KEYS)} className={KIT_BTN2}>
                  All
                </button>
              </div>
              <div className="columns-3 gap-4">
                {groups.map((group) => (
                  <div key={group} className="mb-3 break-inside-avoid">
                    <div className={`${KIT_PANEL_HEAD} mb-0.5`}>{group}</div>
                    {ALL_COLUMNS.filter((c) => c.group === group).map((c) => (
                      <label
                        key={c.key}
                        className="flex items-center gap-2 py-0.5 text-[12.5px] leading-[18px]"
                      >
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
      }
    />
  )
}
