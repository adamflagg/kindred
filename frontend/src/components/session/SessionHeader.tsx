/**
 * SessionHeader component - Compact single-line design
 * Optimized for quick session/scenario switching with minimal vertical space
 */

import { Link, useLocation } from 'react-router'
import { Tent, Trash2, GitCompare, Settings } from 'lucide-react'
import {
  ListPicker,
  ListPickerButton,
  ListPickerOption,
  ListPickerOptions,
} from '../../kit/ListPicker'
import type { Session } from '../../types/app-types'
import { keepSeason } from '../../utils/programUrls'
import { getFormattedSessionName } from '../../utils/sessionDisplay'
import {
  sessionNameToUrl,
  sortSessionsByDate,
  filterSelectableSessions,
} from '../../utils/sessionUtils'
import PreValidateRequestsButton from '../PreValidateRequestsButton'
import ValidateBunkingButton from '../ValidateBunkingButton'
import { BunkingLegendButton } from '../BunkingLegend'
import ModeBadge from '../ModeBadge'
import OptimizeBunksButton from '../OptimizeBunksButton'
import { Chip } from '../../kit/Chip'
import { FailedLine } from '../../kit/QueryGuard'
import { SessionHead } from '../../kit/SessionHead'
import { TitleSwitcher } from '../../kit/TitleSwitcher'
import { BUTTON_LOOK } from '../../kit/buttonLooks'

export interface SessionHeaderProps {
  /** Current session data */
  session: Session
  /** All sessions for the dropdown selector */
  allSessions: Session[]
  /** Current year for validation endpoints */
  currentYear: number
  /** Whether currently in production mode (no scenario selected) */
  isProductionMode: boolean
  /** Currently selected scenario (null if production mode) */
  currentScenario: { id: string; name: string } | null
  /** Available scenarios for the selector */
  scenarios: Array<{ id: string; name: string }>
  /** Whether scenarios are loading */
  scenarioLoading: boolean
  /** The list could not be read: `scenarios` is empty for want of an answer. */
  scenariosFailed?: boolean
  onRetryScenarios?: (() => void) | undefined
  /** Whether solver is currently running */
  isSolving: boolean
  /** Whether solver results are being applied */
  isApplyingResults: boolean
  /** Captured scenario ID during solver operation (for pulse indicator) */
  capturedScenarioId: string | null
  /** Navigate to a different session */
  onSessionChange: (sessionCmId: string) => void
  /** Run the solver with optional time limit and respectLocks flag */
  onRunSolver: (timeLimit?: number, respectLocks?: boolean) => void
  /** Whether to respect locked bunk assignments */
  respectLocks: boolean
  /** Callback when respectLocks toggle changes */
  onRespectLocksChange: (value: boolean) => void
  /** The locked cabins, for Pre-Check */
  lockedBunkCmIds?: number[]
  /** Number of currently locked cabins (0 = full solve, >0 = partial re-solve) */
  lockedCount?: number
  /** Number of unlocked cabins that will be re-solved */
  unlockedCount?: number
  /** Show clear assignments dialog */
  onShowClearDialog: () => void
  /** Show new scenario modal */
  onShowNewScenarioModal: () => void
  /** Show scenario management modal */
  onShowScenarioManagement: () => void
  /** Select a scenario (null for production) */
  onSelectScenario: (scenarioId: string | null) => void
  /** Whether the user has bunking.manage permission (hides management controls when false) */
  canManage?: boolean
}

export default function SessionHeader({
  session,
  allSessions,
  currentYear,
  isProductionMode,
  currentScenario,
  scenarios,
  scenarioLoading,
  scenariosFailed = false,
  onRetryScenarios,
  isSolving,
  isApplyingResults,
  capturedScenarioId,
  onSessionChange,
  onRunSolver,
  respectLocks,
  onRespectLocksChange,
  lockedBunkCmIds,
  lockedCount,
  unlockedCount,
  onShowClearDialog,
  onShowNewScenarioModal,
  onShowScenarioManagement,
  onSelectScenario,
  canManage = true,
}: SessionHeaderProps) {
  const { search } = useLocation()
  const selectableSessions = sortSessionsByDate(
    filterSelectableSessions(allSessions, session.cm_id)
  )
  const showPulse = (isSolving || isApplyingResults) && capturedScenarioId !== null

  // Handle scenario dropdown change - includes "new" option
  const handleScenarioChange = (value: string) => {
    if (value === 'new') {
      onShowNewScenarioModal()
    } else {
      onSelectScenario(value === 'production' ? null : value)
    }
  }

  return (
    <SessionHead
      variant="summer"
      actions={
        <>
          {canManage && (
            <PreValidateRequestsButton
              sessionCmId={session.cm_id}
              year={currentYear}
              scenarioId={currentScenario?.id ?? null}
              {...(lockedBunkCmIds && { lockedBunkCmIds })}
              className="px-3 py-2 text-sm"
            />
          )}
          {canManage && !isProductionMode && (
            <OptimizeBunksButton
              isSolving={isSolving}
              isApplyingResults={isApplyingResults}
              onRunSolver={onRunSolver}
              respectLocks={respectLocks}
              onRespectLocksChange={onRespectLocksChange}
              {...(lockedCount !== undefined && { lockedCount })}
              {...(unlockedCount !== undefined && { unlockedCount })}
            />
          )}
          {/* OD-59 (owner 12-08): validating needs BUNKING_MANAGE on the server, so only a manager sees it. */}
          {canManage && (
            <ValidateBunkingButton
              sessionCmId={session.cm_id}
              year={currentYear}
              sessionName={session.name}
              className="px-3 py-2 text-sm"
            />
          )}
          {canManage && !isProductionMode && currentScenario && (
            <button
              onClick={onShowClearDialog}
              className={BUTTON_LOOK.lodgeSecondaryIcon}
              title="Clear all bunk assignments"
            >
              <Trash2 className="h-4 w-4" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          )}
          <BunkingLegendButton />
        </>
      }
    >
      {/* Single row: session + mode/scenario on left, action buttons pushed right */}
      {/* Session selector — shared with the weekend roster header. */}
      <TitleSwitcher
        icon={Tent}
        label={getFormattedSessionName(session, allSessions)}
        value={session.cm_id.toString()}
        options={selectableSessions.map((s) => ({
          value: s.cm_id.toString(),
          label: getFormattedSessionName(s, allSessions),
        }))}
        onChange={onSessionChange}
        optionsClassName="min-w-[160px]"
      />

      {/* Mode + Scenario controls (manage permission required) */}
      <ModeBadge isProductionMode={isProductionMode} scenarioName={currentScenario?.name} />

      {canManage && (
        <>
          <div className="relative">
            <ListPicker
              value={currentScenario?.id ?? 'production'}
              onChange={handleScenarioChange}
              disabled={scenarioLoading || isSolving || isApplyingResults}
              wrap={false}
            >
              <ListPickerButton
                face="scenario"
                className="max-w-[130px] min-w-[130px]"
                title={currentScenario?.name ?? 'CampMinder'}
              >
                {currentScenario?.name ?? 'CampMinder'}
              </ListPickerButton>
              <ListPickerOptions className="w-auto min-w-[160px]">
                <ListPickerOption value="production">CampMinder</ListPickerOption>
                {scenarios.map((scenario) => (
                  <ListPickerOption key={scenario.id} value={scenario.id}>
                    {scenario.name}
                  </ListPickerOption>
                ))}
                <ListPickerOption value="new" look="action">
                  + New Scenario
                </ListPickerOption>
              </ListPickerOptions>
            </ListPicker>
            {showPulse && (
              <Chip
                as="div"
                shape="dot-pulse-lg"
                tone="dot-solver"
                className="absolute -top-1.5 -right-1.5"
              />
            )}
          </div>

          {scenariosFailed && (
            <FailedLine onRetry={onRetryScenarios} className="">
              Couldn&apos;t load the scenarios.
            </FailedLine>
          )}

          <button
            onClick={onShowScenarioManagement}
            className={BUTTON_LOOK.lodgeGhostIconMuted}
            title="Manage Scenarios"
          >
            <Settings className="h-4 w-4" />
          </button>

          {scenarios.length > 0 && (
            <Link
              to={keepSeason(`/summer/session/${sessionNameToUrl(session.name)}/compare`, search)}
              className={BUTTON_LOOK.lodgeGhostIconMuted}
              title="Compare scenarios"
            >
              <GitCompare className="h-4 w-4" />
            </Link>
          )}
        </>
      )}
    </SessionHead>
  )
}
