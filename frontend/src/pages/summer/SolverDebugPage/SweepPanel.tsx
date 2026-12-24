import { Zap } from 'lucide-react'
import { Chip, ChipButton } from '../../../kit/Chip'
import { DisclosureButton } from '../../../kit/Disclosure'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Card } from '../../../kit/CardSurface'
import { Picker } from '../../../kit/Picker'
import { KIT_BAND_BORDER } from '../../../kit/kitStyles'
import {
  KIT_BAND,
  KIT_BTN,
  KIT_BTN2,
  KIT_BTN_DANGER2,
  KIT_CARD_HEADING,
  KIT_FIELD,
  KIT_NUM,
  KIT_SMALL,
  KIT_SUBHEAD,
} from '../../../kit/tokens'

const SWEEP_PANEL_STORAGE_KEY = 'solver-debug.sweep-panel-expanded'

export interface SweepPanelSession {
  id: string
  cm_id: number
  name: string
  year: number
  attendee_count?: number // optional — older callers may not provide it
}

export interface SweepPanelScenario {
  id: string
  name: string
  session_id: number
}

export interface SweepPanelPayload {
  session_id?: number
  scenario_id?: string
  time_budgets: number[]
  label?: string
}

export interface SweepBudgetProgress {
  seconds: number
  walltime: number | null
  state: 'done' | 'running' | 'pending'
}

export interface InFlightSweep {
  sweep_id: string
  completed: number
  total: number
  budgets?: SweepBudgetProgress[]
}

export interface SweepPanelProps {
  sessions: SweepPanelSession[]
  scenarios: SweepPanelScenario[]
  onRunSweep: (req: SweepPanelPayload) => void | Promise<void>
  onCancelSweep: (sweepId: string) => void
  inFlightSweep: InFlightSweep | null
  preCheckImpossibilityCount?: number
  preCheckEntirelyImpossibleCount?: number
  preCheckIsLoading?: boolean
  preCheckIsError?: boolean
  onOpenPreCheck?: () => void
  onSessionChange?: (sessionCmId: number) => void
}

function formatBudget(b: SweepBudgetProgress): string {
  if (b.state === 'done')
    return b.walltime !== null
      ? `${b.seconds}s done in ${b.walltime.toFixed(1)}s`
      : `${b.seconds}s done`
  if (b.state === 'running') return `${b.seconds}s running…`
  return `${b.seconds}s pending`
}

const DEFAULT_BUDGETS = [30, 60, 180, 300]

export function SweepPanel({
  sessions,
  scenarios,
  onRunSweep,
  onCancelSweep,
  inFlightSweep,
  preCheckImpossibilityCount,
  preCheckEntirelyImpossibleCount,
  preCheckIsLoading,
  preCheckIsError,
  onOpenPreCheck,
  onSessionChange,
}: SweepPanelProps) {
  const [expanded, setExpanded] = useState<boolean>(() => {
    const stored = localStorage.getItem(SWEEP_PANEL_STORAGE_KEY)
    return stored == null ? true : stored === 'true'
  })

  const isMounted = useRef(false)
  useEffect(() => {
    if (!isMounted.current) {
      isMounted.current = true
      return
    }
    localStorage.setItem(SWEEP_PANEL_STORAGE_KEY, String(expanded))
  }, [expanded])

  // The user's explicit session pick (null = follow default — the last session in
  // the list, which is typically the most recent / highest cm_id). Tracked
  // separately from the resolved value so we don't need an effect to backfill
  // when sessions data arrives after the first render.
  const [pickedSessionCmId, setPickedSessionCmId] = useState<number | null>(null)
  const [pickedSourceValue, setPickedSourceValue] = useState<string>('production')
  const [budgets, setBudgets] = useState<number[]>(DEFAULT_BUDGETS)
  const [budgetDraft, setBudgetDraft] = useState<string>('')
  const [label, setLabel] = useState<string>('')

  const sessionCmId = pickedSessionCmId ?? sessions.at(-1)?.cm_id ?? 0
  const sessionScenarios = scenarios.filter((s) => s.session_id === sessionCmId)

  // Notify parent when the resolved session changes (including initial default).
  useEffect(() => {
    if (sessionCmId > 0) onSessionChange?.(sessionCmId)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only fire when sessionCmId changes; onSessionChange is a stable callback prop
  }, [sessionCmId])
  // Drop the picked source if it no longer belongs to the selected session,
  // otherwise we'd submit a scenario_id from a different session. Computed each
  // render so changing the session immediately clears a stale scenario.
  const sourceValue =
    pickedSourceValue === 'production' || sessionScenarios.some((s) => s.id === pickedSourceValue)
      ? pickedSourceValue
      : 'production'

  const labelId = useId()

  const isSubmittable = sessionCmId > 0 && budgets.length > 0 && !inFlightSweep

  const handleRun = () => {
    if (!isSubmittable) return
    const payload: SweepPanelPayload = {
      time_budgets: budgets,
    }
    if (label) payload.label = label
    if (sourceValue === 'production') {
      payload.session_id = sessionCmId
    } else {
      payload.scenario_id = sourceValue
    }
    void onRunSweep(payload)
  }

  const removeBudget = (b: number) =>
    setBudgets((prev) => {
      const idx = prev.indexOf(b)
      if (idx === -1) return prev
      return [...prev.slice(0, idx), ...prev.slice(idx + 1)]
    })

  const addBudget = () => {
    const n = budgetDraft ? parseInt(budgetDraft, 10) : NaN
    if (!Number.isFinite(n) || n <= 0) return
    setBudgets((prev) => (prev.includes(n) ? prev : [...prev, n].sort((a, b) => a - b)))
    setBudgetDraft('')
  }

  return (
    <Card surface="kit">
      {/* Header row — always visible */}
      <div className="flex items-center justify-between px-3 py-2">
        <h3 className={`${KIT_CARD_HEADING} flex items-center gap-2`}>
          <Zap className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          Run benchmark sweep
        </h3>
        <div className="mr-2 ml-auto flex items-center gap-2">
          {preCheckIsLoading && typeof preCheckImpossibilityCount !== 'number' ? (
            <ChipButton
              disabled
              shape="full-2.5x0.5-xs-m+border"
              tone="gray-50.gray-500.b-gray-200.nodark"
            >
              … Pre-check · checking
            </ChipButton>
          ) : preCheckIsError && typeof preCheckImpossibilityCount !== 'number' ? (
            <ChipButton
              onClick={(e) => {
                e.stopPropagation()
                onOpenPreCheck?.()
              }}
              shape="full-2.5x0.5-xs-m+border"
              tone="red-50.red-700.b-red-300.nodark.hov"
            >
              ⚠ Pre-check · failed
            </ChipButton>
          ) : typeof preCheckImpossibilityCount === 'number' ? (
            <ChipButton
              onClick={(e) => {
                e.stopPropagation()
                onOpenPreCheck?.()
              }}
              shape="full-2.5x0.5-xs-m+border"
              tone={
                preCheckImpossibilityCount > 0
                  ? 'amber-100.amber-900.b-amber-400.nodark.hov'
                  : 'green-50.green-800.b-green-300.nodark.hov'
              }
            >
              {preCheckImpossibilityCount > 0
                ? `⚠ Pre-check · ${preCheckImpossibilityCount} issues`
                : '✓ Pre-check · no issues'}
            </ChipButton>
          ) : null}
          {typeof preCheckEntirelyImpossibleCount === 'number' &&
          preCheckEntirelyImpossibleCount > 0 ? (
            <ChipButton
              onClick={(e) => {
                e.stopPropagation()
                onOpenPreCheck?.()
              }}
              shape="full-2.5x0.5-xs-m+border"
              tone="red-100.red-900.b-red-400.nodark.hov"
            >
              {`🛑 ${preCheckEntirelyImpossibleCount} entirely-impossible MP ${
                preCheckEntirelyImpossibleCount === 1 ? 'camper' : 'campers'
              }`}
            </ChipButton>
          ) : null}
        </div>
        <DisclosureButton
          variant="iconOnly"
          open={expanded}
          onToggle={() => setExpanded((e) => !e)}
        />
      </div>

      {/* In-flight banner — always visible (status info, not config) */}
      {inFlightSweep ? (
        <div
          className={`${KIT_BAND} ${KIT_BAND_BORDER} flex flex-wrap items-center gap-3 border-y px-3 py-2 text-sm`}
        >
          <Chip
            as="div"
            shape="full-0x0-inherit+animate-pulse+h-2+w-2"
            tone="amber-500.noink.nodark"
          />
          <span className="font-medium">Sweep {inFlightSweep.sweep_id} in progress</span>
          {inFlightSweep.total > 0 ? (
            <span className="text-muted-foreground">
              — {inFlightSweep.completed} of {inFlightSweep.total} complete
            </span>
          ) : (
            <span className="text-muted-foreground">— spinning up…</span>
          )}
          {inFlightSweep.budgets && inFlightSweep.budgets.length > 0 ? (
            <span className={KIT_SMALL}>
              ({inFlightSweep.budgets.map(formatBudget).join(', ')})
            </span>
          ) : null}
          <button
            onClick={() => onCancelSweep(inFlightSweep.sweep_id)}
            className={`${KIT_BTN_DANGER2} ml-auto`}
          >
            ⨯ Cancel after current
          </button>
        </div>
      ) : null}

      {/* Collapsible body */}
      {expanded && (
        <div className="border-border space-y-3 border-t px-3 py-3">
          <div className="flex flex-wrap items-end gap-3">
            <SweepField label="Session">
              <Picker
                label="Session"
                size="field"
                value={sessionCmId}
                options={sessions.map((s) => ({
                  value: s.cm_id,
                  label: `${s.name} — ${String(s.year)}${s.attendee_count != null ? ` (${String(s.attendee_count)})` : ''}`,
                }))}
                placeholder="No sessions"
                onChange={setPickedSessionCmId}
              />
            </SweepField>
            <SweepField label="Source">
              <Picker
                label="Source"
                size="field"
                value={sourceValue}
                options={[
                  { value: 'production', label: 'CM', group: 'CampMinder' },
                  ...sessionScenarios.map((s) => ({
                    value: s.id,
                    label: s.name,
                    group: 'Scenarios',
                  })),
                ]}
                onChange={setPickedSourceValue}
              />
            </SweepField>
            <div className="min-w-[220px] flex-1">
              <label htmlFor={labelId} className={`${KIT_SUBHEAD} mb-1 block`}>
                Label (optional)
              </label>
              <input
                id={labelId}
                className={`${KIT_FIELD} w-full`}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. post-grade-spread-cleanup"
              />
            </div>
            <button onClick={handleRun} disabled={!isSubmittable} className={`${KIT_BTN} mb-0.5`}>
              ▶ Run sweep
            </button>
          </div>

          <SweepField label="Time budgets">
            <div className="flex flex-wrap items-center gap-1.5">
              {budgets.map((b) => (
                <button
                  key={b}
                  onClick={() => removeBudget(b)}
                  className={KIT_BTN2}
                  title="click to remove"
                >
                  {b}s ×
                </button>
              ))}
              <input
                type="number"
                min={1}
                aria-label="Add budget in seconds"
                value={budgetDraft}
                onChange={(e) => setBudgetDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addBudget()
                  }
                }}
                placeholder="90"
                className={`${KIT_NUM} w-16`}
              />
              <button type="button" onClick={addBudget} className={KIT_BTN2}>
                + add
              </button>
              <span className={`${KIT_SMALL} ml-2`}>
                Sequential runs at each time budget. Inputs frozen at kickoff.
              </span>
            </div>
          </SweepField>
        </div>
      )}
    </Card>
  )
}

/** A field under its small label. The kit picker names itself, so the words are not a label element. */
function SweepField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <span className={`${KIT_SUBHEAD} mb-1 block`}>{label}</span>
      {children}
    </div>
  )
}
