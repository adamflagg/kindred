/**
 * The head of the Summer board (owner, 2026-12-28, question 287: "2 without numbers"): the green band with the session
 * and its scenario on the left, and on the right what staff do in order, joined in one shape: Pre-Check, Optimize (on a
 * draft only) and Check Bunking. Clear stands apart from them, in red.
 */

import { useState } from 'react'
import { useLocation } from 'react-router'
import { Tent, Trash2 } from 'lucide-react'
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
import OptimizeBunksButton from '../OptimizeBunksButton'
import { ScenarioLine } from '../ScenarioLine'
import { BandButton, BandRule } from '../../kit/BandActions'
import { SessionHead } from '../../kit/SessionHead'
import { TitleSwitcher } from '../../kit/TitleSwitcher'
import { StepStrip } from '../../kit/StepStrip'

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
  /** Whether the run keeps friend groups together; cabin locks hold either way */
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

  /**
   * Why each check failed, and on which board: on another session or scenario the words would be untrue. The year is in
   * it because CampMinder reuses a session's id across seasons.
   */
  const board = `${String(currentYear)}:${session.cm_id}/${currentScenario?.id ?? ''}`
  const [failures, setFailures] = useState<
    Partial<Record<'preCheck' | 'check', { board: string; words: string }>>
  >({})
  const failedHere = Object.entries(failures).filter(([, failure]) => failure.board === board)
  const onFailed = (which: 'preCheck' | 'check') => (words: string | null) => {
    setFailures(({ [which]: _old, ...other }) =>
      words === null ? other : { ...other, [which]: { board, words } }
    )
  }

  return (
    <SessionHead
      icon={Tent}
      title={
        // The session selector, shared with the weekend roster's header.
        <TitleSwitcher
          label={getFormattedSessionName(session, allSessions)}
          value={session.cm_id.toString()}
          options={selectableSessions.map((s) => ({
            value: s.cm_id.toString(),
            label: getFormattedSessionName(s, allSessions),
          }))}
          onChange={onSessionChange}
          optionsClassName="min-w-[160px]"
        />
      }
      line={
        <ScenarioLine
          active={currentScenario}
          scenarios={scenarios}
          canManage={canManage}
          disabled={scenarioLoading || isSolving || isApplyingResults}
          running={showPulse}
          failed={scenariosFailed}
          onRetry={onRetryScenarios}
          onSelect={onSelectScenario}
          onNew={onShowNewScenarioModal}
          onManage={onShowScenarioManagement}
          compareTo={
            scenarios.length > 0
              ? keepSeason(`/summer/session/${sessionNameToUrl(session.name)}/compare`, search)
              : undefined
          }
        />
      }
      alert={
        failedHere.length > 0
          ? failedHere.map(([which, { words }]) => (
              <span key={which} className="block">
                {words}
              </span>
            ))
          : undefined
      }
      actions={
        <>
          {/* OD-59 (owner 12-08): validating needs BUNKING_MANAGE on the server, so only a manager sees it. */}
          {canManage && (
            <StepStrip>
              <PreValidateRequestsButton
                sessionCmId={session.cm_id}
                year={currentYear}
                scenarioId={currentScenario?.id ?? null}
                {...(lockedBunkCmIds && { lockedBunkCmIds })}
                onFailed={onFailed('preCheck')}
              />
              {!isProductionMode && (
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
              <ValidateBunkingButton
                sessionCmId={session.cm_id}
                year={currentYear}
                sessionName={session.name}
                onFailed={onFailed('check')}
              />
            </StepStrip>
          )}
          {canManage && !isProductionMode && currentScenario && (
            <>
              <BandRule />
              <BandButton
                tone="red"
                onClick={onShowClearDialog}
                title="Clear all bunk assignments"
                icon={<Trash2 className="h-[15px] w-[15px]" />}
              >
                Clear
              </BandButton>
            </>
          )}
          <BunkingLegendButton />
        </>
      }
    />
  )
}
