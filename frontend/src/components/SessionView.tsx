import { useState, useEffect, useCallback, useMemo, Activity } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { toast } from '../kit/toast'
import { socialGraphService } from '../services/socialGraph'
import { useAuth } from '../contexts/AuthContext'
import { useYear } from '../hooks/useCurrentYear'
import type { PersonsResponse } from '../types/pocketbase-types'
import { useAppChromeHeight } from '../hooks/useAppChromeHeight'
import { useScenario } from '../hooks/useScenario'
import { useApiWithAuth } from '../hooks/useApiWithAuth'
import { usePermissions } from '../hooks/usePermissions'
import { Permission } from '../constants/permissions'
import {
  useSessionHierarchy,
  useSolverOperations,
  useCamperMovement,
  useSessionBunks,
  useSessionCampers,
  useBunkRequestsCount,
  useLockedBunks,
  useResetPartialResolveOnSessionChange,
} from '../hooks/session'
import { scopeLockedToBunks } from '../hooks/session/scopeLockedToBunks'
import SolverProgressModal, { useSolverProgress } from './SolverProgressModal'
import SolverDiagnosticsModal from './SolverDiagnosticsModal'
import type { SolverDiagnostics } from '../services/solver'
import {
  hasReviewableDiagnostics,
  nameBrokenKeepAparts,
  nameCampersInCabins,
  resolveYields,
} from '../utils/solverDiagnostics'

import { isValidTab, type ValidTab, sessionNameToUrl } from '../utils/sessionUtils'
import { keepSeason } from '../utils/programUrls'
import { SessionMissing } from './SessionMissing'
import BunkingBoardByArea from './BunkingBoardByArea'
import RequestReviewPanel from './RequestReviewPanel'
import CampersView from './CampersView'
import FriendGroupsView from './FriendGroupsView'
import NewScenarioModal from './NewScenarioModal'
import ScenarioManagementModal from './ScenarioManagementModal'
import {
  SessionHeader,
  AreaFilterBar,
  SessionTabs,
  ClearAssignmentsDialog,
  type BunkArea,
} from './session'
import { useSolverConfigValue } from '../hooks/useSolverConfig'
import { DEFAULT_BUNK_CAPACITY } from '../utils/capacityConstants'
import BoardMarksFailed from './BoardMarksFailed'
import { BunkRequestProvider } from '../providers/BunkRequestProvider'
import { CamperHistoryProvider } from '../providers/CamperHistoryProvider'
import { useLockGroupContext } from '../contexts/LockGroupContext'
import { SubjectNotesScope } from './notes/SubjectNotesScope'
import { scenarioForWeekend } from './weekend/weekendScenario'
import { useRetainedDialog } from '../hooks/useRetainedDialog'
import { StickyNav } from '../kit/AppNav'
import { LoadError, FailedLine } from '../kit/QueryGuard'
import { EmptyPanel, LoadingBlock } from '../kit/States'
import type { Bunk, Camper } from '../types/app-types'

const NO_BUNKS: Bunk[] = []
const NO_CAMPERS: Camper[] = []

export default function SessionView() {
  const { sessionId, '*': tabPath } = useParams<{
    sessionId: string
    '*': string
  }>() // sessionId can be friendly URL or numeric
  const navigate = useNavigate()
  const { search } = useLocation()
  const currentYear = useYear()
  const { isLoading: authLoading } = useAuth()
  const { fetchWithAuth } = useApiWithAuth()
  const {
    currentScenario: openScenario,
    scenarios,
    loadScenarios,
    selectScenario,
    isLoading: scenarioIsLoading,
    isMutating: scenarioIsMutating,
    loadError: scenariosError,
    reloadScenarios,
  } = useScenario()
  const scenarioLoading = scenarioIsLoading || scenarioIsMutating
  const { setSessionPbId: setLockGroupSessionPbId } = useLockGroupContext()
  const { hasPermission } = usePermissions()
  const canManage = hasPermission(Permission.BUNKING_MANAGE)

  // Extract tab from URL path
  const activeTab = (isValidTab(tabPath ?? '') ? tabPath : 'bunks') as ValidTab

  // Redirect non-manage users away from the requests tab
  useEffect(() => {
    if (!canManage && activeTab === 'requests' && sessionId) {
      void navigate(keepSeason(`/summer/session/${sessionId}/bunks`, search), { replace: true })
    }
  }, [canManage, activeTab, sessionId, search, navigate])

  // Session hierarchy hook - handles session lookups, sub-sessions, AG sessions
  const { session, allSessionsForLookup, agSessions, showAgArea, selectedSession, missing } =
    useSessionHierarchy({ sessionId, tabPath: tabPath ?? '' })

  // The provider hears which session this is after the first draw, so what it has open may still belong to the
  // last one. That reads as CampMinder here, as on a weekend: never passed through (`scenarioForWeekend`).
  const boardScenarioId = scenarioForWeekend(openScenario, session?.cm_id ?? null)
  const currentScenario = boardScenarioId === '' ? null : openScenario
  const isProductionMode = currentScenario === null

  // UI state
  // kindred#2538: always-mounted so ui/Modal's 150ms leave can play.
  // <true> rather than <void>: this dialog retains no payload, but eslint's
  // @typescript-eslint/no-invalid-void-type bans a void type argument, and
  // tsc alone does not -- kindred#2549's review flagged that the hook cannot
  // express the no-snapshot variant, and this is the shape of that gap. The
  // literal is inert; only isOpen and nonce are read.
  const newScenarioDialog = useRetainedDialog<true>()
  const headerHeight = useAppChromeHeight()
  const [showScenarioManagementModal, setShowScenarioManagementModal] = useState(false)
  const [showClearDialog, setShowClearDialog] = useState(false)
  const [selectedBunkArea, setSelectedBunkArea] = useState<BunkArea>('all')
  // Here, not in the board: the amber words beside the tabs open the board's list of unassigned campers.
  const [queueOpen, setQueueOpen] = useState(false)
  // Shut when the session changes, during render, as the weekend page does. The year and the id, because CampMinder
  // reuses a session's id across seasons.
  const boardOf = `${String(currentYear)}:${String(session?.cm_id)}`
  const [lastBoardOf, setLastBoardOf] = useState(boardOf)
  if (boardOf !== lastBoardOf) {
    setLastBoardOf(boardOf)
    setQueueOpen(false)
  }

  // Fetch solver config values
  const autoApplyEnabled = useSolverConfigValue('solver.auto_apply_enabled', true) as boolean
  const autoApplyTimeout = useSolverConfigValue('solver.auto_apply_timeout', 0) as number
  // Hardcoded constant (Phase 2 cabin-capacity cleanup); previously read
  // `constraint.cabin_capacity.standard` from the config table.
  const defaultBunkCapacity = DEFAULT_BUNK_CAPACITY

  // #1638 — diagnostics modal state, on the shared retained-snapshot hook
  // (kindred#2541). The payload has to outlive the close for Modal's 150ms
  // exit fade to have anything to paint; `close()` cannot drop it and
  // `afterLeave` releases it once the fade completes. No `resetWhen`: the
  // payload is a solver RESULT, not a query the parent can lose.
  //
  // DESTRUCTURED, unlike the other three sites, because this one feeds a
  // `useCallback` dep list: the hook's returned container is a fresh object
  // each render, and `react-hooks/exhaustive-deps` demands the whole receiver
  // when a method is CALLED off it — so `diagnosticsDialog.open` in the deps
  // below would have had to become `diagnosticsDialog`, rebuilding `runSolver`
  // on every open and close. The members themselves are stable.
  const {
    data: diagnostics,
    isOpen: diagnosticsOpen,
    open: openDiagnostics,
    close: closeDiagnostics,
    afterLeave: releaseDiagnostics,
  } = useRetainedDialog<SolverDiagnostics>()

  // Solver progress modal
  const solverProgress = useSolverProgress()

  // Respect locks toggle (localStorage-backed)
  const [respectLocks, setRespectLocks] = useState(() => {
    if (typeof window === 'undefined') return true
    return localStorage.getItem('solver-respect-locks') !== 'false'
  })

  const handleRespectLocksChange = (value: boolean) => {
    setRespectLocks(value)
    localStorage.setItem('solver-respect-locks', String(value))
  }

  // Ephemeral cabin-lock state for partial re-solve (#1609).
  const { lockedBunkCmIds, toggleBunkLock, lockAll, unlockAll } = useLockedBunks()

  // Data fetching hooks — campers must be available before handleRunSolver
  // so camperNameById (which depends on campers) can be used in the callback.
  const {
    data: loadedBunks,
    error: bunksError,
    isLoadingError: bunksFailed,
    refetch: refetchBunks,
  } = useSessionBunks({
    selectedSession,
    sessionCmId: session?.cm_id,
    agSessions,
    currentYear,
  })
  const bunks = loadedBunks ?? NO_BUNKS

  // Filtered locked set — only ids that exist in the current session's bunk
  // list. Stale ids from a previously-viewed session (no remount → raw set
  // survives) are silently dropped here so the solver always runs in full mode
  // when switching sessions (#1609 fix #2). Also ensures lock/unlock counts
  // match the visible bunk set under area filtering (#1609 fix #6).
  // NOTE: per-card lock UI (isLocked, badges) still reads the raw set so
  // individual card states are unaffected.
  const filteredLockedBunkCmIds = useMemo(
    () => scopeLockedToBunks(lockedBunkCmIds, bunks),
    [lockedBunkCmIds, bunks]
  )

  // Derived locked/unlocked counts + array for solver and header display.
  // All three are based on the filtered set so they stay consistent with each
  // other and with what the solver actually receives.
  const lockedBunkCmIdsArray = useMemo(
    () => Array.from(filteredLockedBunkCmIds),
    [filteredLockedBunkCmIds]
  )
  const lockedCount = filteredLockedBunkCmIds.size
  const unlockedCount = useMemo(
    () => bunks.filter((b) => !filteredLockedBunkCmIds.has(b.cm_id)).length,
    [bunks, filteredLockedBunkCmIds]
  )

  // Solver operations hook
  const {
    isSolving,
    isApplyingResults,
    capturedScenarioId,
    handleRunSolver: runSolverInternal,
    handleClearAssignments,
  } = useSolverOperations({
    selectedSession: selectedSession || '',
    currentYear,
    currentScenario,
    scenarios,
    autoApplyEnabled,
    autoApplyTimeout,
    fetchWithAuth,
    respectLocks,
    lockedBunkCmIds: lockedBunkCmIdsArray,
  })

  const {
    data: loadedCampers,
    error: campersError,
    isLoadingError: campersFailed,
    refetch: refetchCampers,
  } = useSessionCampers({
    selectedSession,
    agSessions,
    currentYear,
    scenarioId: currentScenario?.id,
  })
  const campers = loadedCampers ?? NO_CAMPERS

  // Nothing to draw because a read failed. A later refresh that fails keeps the board it had, under one line.
  const boardError = (campersFailed ? campersError : null) ?? (bunksFailed ? bunksError : null)
  const retryBoard = () => {
    if (campersError) void refetchCampers()
    if (bunksError) void refetchBunks()
  }
  // Or because it is not here yet: the first try, or the quiet second one after a failure.
  const boardLoading = !boardError && !(loadedCampers && loadedBunks)
  const boardReady = !boardError && !boardLoading
  const boardRefreshFailed = boardReady && Boolean(campersError ?? bunksError)

  // #1638 — name map for resolving parent-NBW yield cm_ids to display names.
  const camperNameById = useMemo(
    () =>
      new Map<number, string>(
        campers.map((c) => [c.person_cm_id, `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim()])
      ),
    [campers]
  )

  // Wrapped handleRunSolver that coordinates with progress modal
  // respectLocks is already wired through useSolverOperations state, so
  // we accept (but don't use) it from the button to satisfy the type signature
  const handleRunSolver = useCallback(
    async (timeLimit: number = 60, _respectLocks?: boolean) => {
      // Start progress modal
      solverProgress.start(timeLimit, currentScenario?.name)

      // Run the solver (this handles its own toasts internally)
      const result = await runSolverInternal(timeLimit)

      if (result.success) {
        // A camper the save skipped is not in the cabin the solver picked, and is named as skipped instead.
        const skipped = new Set(result.skipped?.map((c) => c.person_cm_id))
        const validation = result.stats?.request_validation
        // Show stats in modal
        solverProgress.complete({
          satisfied_request_count: result.stats?.satisfied_request_count,
          satisfied_constraints: result.stats?.satisfied_constraints,
          total_requests: result.stats?.total_requests,
          total_constraints: result.stats?.total_constraints,
          assignments_changed: result.stats?.assignments_changed,
          new_assignments: result.stats?.new_assignments,
          request_validation: result.stats?.request_validation,
          saved: result.saved,
          skipped_campers: result.skipped,
          staff_keep_aparts_broken: nameBrokenKeepAparts(
            validation?.staff_separations_broken?.filter(
              (pair) => !skipped.has(pair.subject_cm) && !skipped.has(pair.target_cm)
            ),
            campers
          ),
          campers_without_family_request: nameCampersInCabins(
            validation?.campers_without_family_request?.filter((c) => !skipped.has(c.person_cm)),
            campers
          ),
          // #1638 Stream C — resolve parent-NBW yields to names for its notice.
          parent_separation_yields: resolveYields(
            validation?.parent_nbw_yielded?.filter(
              (y) => !skipped.has(y.subject_cm) && !skipped.has(y.target_cm)
            ),
            camperNameById
          ),
        })
      } else if (result.diagnostics && hasReviewableDiagnostics(result.diagnostics)) {
        // #1638 — persistent review surface replaces the transient red box.
        solverProgress.close()
        openDiagnostics(result.diagnostics)
      } else if (result.saveFailed) {
        solverProgress.fail(result.errorMessage ?? 'Could not save the results', 'save')
      } else {
        // Generic failure (no diagnostics, e.g. transport/PB error) — keep the
        // existing inline error box.
        solverProgress.fail(result.errorMessage ?? 'Optimization failed')
      }
    },
    [
      solverProgress,
      runSolverInternal,
      currentScenario?.name,
      camperNameById,
      campers,
      openDiagnostics,
    ]
  )

  // Reset selected area if All-Gender is selected but no longer available (render-time check)
  if (selectedBunkArea === 'all-gender' && !showAgArea) {
    setSelectedBunkArea('all')
  }

  // Load scenarios when session changes
  useEffect(() => {
    if (session?.cm_id) {
      void loadScenarios(session.cm_id)
    }
  }, [session?.cm_id, loadScenarios])

  // Set lock group session PB ID when session changes
  useEffect(() => {
    if (session?.id) {
      setLockGroupSessionPbId(session.id)
    }
  }, [session?.id, setLockGroupSessionPbId])

  // Locks and overflow are per-session ephemeral state; clear both when the
  // session or season changes so they never leak into a different solve (#1609).
  useResetPartialResolveOnSessionChange(selectedSession, currentYear, unlockAll)

  // When the user unlocks the last bunk in scope (lockedCount >0 → 0), reset
  // overflow so a partial-re-solve opt-in doesn't silently carry into the
  // next full solve. Toggling overflow at lockedCount=0 still sticks.

  // #1310 — feed in-session campers into RequestReviewPanel as the seed for
  // its personMap. The panel only needs cm_id + names + grade for display and
  // search, but the prop is typed as PersonsResponse[] (full PB shape) for
  // homogeneity with the fetched persons. The cast bypasses the fact that
  // many PersonsResponse fields are unused by request rows.
  const requestSeedPersons = useMemo(
    () =>
      campers.map((c) => ({
        cm_id: c.person_cm_id,
        first_name: c.first_name ?? '',
        last_name: c.last_name ?? '',
        preferred_name: c.preferred_name ?? '',
        grade: c.grade,
        year: currentYear,
      })) as unknown as PersonsResponse[],
    [campers, currentYear]
  )

  const { data: bunkRequestsCount } = useBunkRequestsCount({
    selectedSession,
    sessionCmId: session?.cm_id,
    currentYear,
    agSessions,
  })

  // Camper movement hook
  const { moveCamper, moveCampers } = useCamperMovement({
    selectedSession: selectedSession || '',
    currentYear,
    currentScenario,
    fetchWithAuth,
  })

  const graphScenarioId = currentScenario?.id ?? null
  // Ask for the session graph on load (only if the session has bunk requests). Nothing here reads the
  // answer: the request fills the API's own cache, which a cabin's graph window is then built from.
  useEffect(() => {
    // Wait for auth to complete before fetching (prevents race condition)
    if (authLoading) return
    if (!selectedSession || !bunkRequestsCount) return

    const sessionCmId = parseInt(selectedSession, 10)
    if (!isNaN(sessionCmId)) {
      socialGraphService
        .getSessionSocialGraph(sessionCmId, currentYear, fetchWithAuth, graphScenarioId)
        .catch((error) => {
          // Only log actual errors, not empty graphs
          if (!error.message?.includes('no social graph data')) {
            console.error('Failed to pre-warm the session graph:', error)
          }
        })
    }
  }, [authLoading, selectedSession, currentYear, bunkRequestsCount, fetchWithAuth, graphScenarioId])

  // Handle clear dialog close after successful clear
  const onClearAssignments = async () => {
    await handleClearAssignments()
    setShowClearDialog(false)
  }

  if (!sessionId) {
    return <EmptyPanel title="Invalid session URL" />
  }

  // No session, or its record arrives on the next render: never "not found" while it is unknown.
  if (missing || !session) {
    return <SessionMissing missing={missing ?? { status: 'loading' }} program="summer" />
  }

  const selectedSessionCmId = parseInt(selectedSession ?? '', 10)

  return (
    <div>
      {/* Header */}
      <SessionHeader
        session={session}
        allSessions={allSessionsForLookup}
        currentYear={currentYear}
        isProductionMode={isProductionMode}
        currentScenario={currentScenario}
        scenarios={scenarios}
        scenarioLoading={scenarioLoading}
        scenariosFailed={Boolean(scenariosError)}
        onRetryScenarios={reloadScenarios}
        isSolving={isSolving}
        isApplyingResults={isApplyingResults}
        capturedScenarioId={capturedScenarioId}
        onSessionChange={(sessionCmId) => {
          const selectedSess = allSessionsForLookup.find((s) => s.cm_id.toString() === sessionCmId)
          if (selectedSess) {
            // Preserve the current tab when switching sessions
            void navigate(
              keepSeason(
                `/summer/session/${sessionNameToUrl(selectedSess.name)}/${activeTab}`,
                search
              )
            )
          }
        }}
        onRunSolver={handleRunSolver}
        respectLocks={respectLocks}
        onRespectLocksChange={handleRespectLocksChange}
        lockedBunkCmIds={lockedBunkCmIdsArray}
        lockedCount={lockedCount}
        unlockedCount={unlockedCount}
        onShowClearDialog={() => setShowClearDialog(true)}
        onShowNewScenarioModal={() => newScenarioDialog.open(true)}
        onShowScenarioManagement={() => setShowScenarioManagementModal(true)}
        onSelectScenario={selectScenario}
        canManage={canManage}
      />

      {/* Unified Navigation Region: the tabs, with the board's figures and area filter at the end of their row */}
      <StickyNav headerHeight={headerHeight}>
        <SessionTabs
          sessionId={sessionId}
          activeTab={activeTab}
          camperCount={loadedCampers?.length}
          requestCount={bunkRequestsCount}
          canManage={canManage}
          sessionCmId={session.cm_id}
          agSessionCmIds={agSessions.map((s) => s.cm_id)}
          sessionName={session.name}
          campers={campers}
          bunks={bunks}
          figures={
            activeTab === 'bunks' &&
            boardReady && (
              <AreaFilterBar
                selectedArea={selectedBunkArea}
                onAreaChange={setSelectedBunkArea}
                showAgArea={showAgArea}
                bunks={bunks}
                campers={campers}
                agSessionCmIds={agSessions.map((s) => s.cm_id)}
                onShowUnassigned={() => setQueueOpen((open) => !open)}
              />
            )
          }
        />
      </StickyNav>

      {/* Content - Using Activity to preserve state across tab switches */}
      <div className="pt-4">
        {boardError && (activeTab === 'bunks' || activeTab === 'campers') && (
          <LoadError label="board" error={boardError} onRetry={retryBoard} />
        )}
        {boardLoading && (activeTab === 'bunks' || activeTab === 'campers') && (
          <LoadingBlock>Loading the board...</LoadingBlock>
        )}
        {boardRefreshFailed && (activeTab === 'bunks' || activeTab === 'campers') && (
          <FailedLine onRetry={retryBoard} />
        )}

        {/* Bunks Tab - preserves drag state and complex board state */}
        <Activity mode={activeTab === 'bunks' && boardReady ? 'visible' : 'hidden'}>
          <BunkRequestProvider sessionCmId={session.cm_id || 0}>
            <CamperHistoryProvider
              sessionCmId={session.cm_id || 0}
              camperPersonIds={campers.map((c) => c.person_cm_id)}
            >
              <BoardMarksFailed />
              {/* Notes are editable on the live view even though summer
                  placement is not (a note is not a placement). */}
              <SubjectNotesScope
                year={currentYear}
                sessionCmId={session.cm_id || 0}
                scenarioId={boardScenarioId}
                scenarioName={currentScenario?.name ?? ''}
                canManage={canManage}
              >
                <BunkingBoardByArea
                  sessionId={sessionId || ''}
                  sessionCmId={session.cm_id || 0}
                  bunks={bunks}
                  campers={campers}
                  selectedArea={selectedBunkArea}
                  onAreaChange={setSelectedBunkArea}
                  onCamperMove={moveCamper}
                  onCampersMove={moveCampers}
                  isProductionMode={isProductionMode}
                  defaultCapacity={defaultBunkCapacity}
                  lockedBunkCmIds={lockedBunkCmIds}
                  onToggleBunkLock={toggleBunkLock}
                  onLockAll={lockAll}
                  onUnlockAll={unlockAll}
                  queueOpen={queueOpen}
                  onQueueOpenChange={setQueueOpen}
                />
              </SubjectNotesScope>
            </CamperHistoryProvider>
          </BunkRequestProvider>
        </Activity>

        {/* Campers Tab - preserves filter/sort state */}
        <Activity mode={activeTab === 'campers' && boardReady ? 'visible' : 'hidden'}>
          <CampersView
            sessionId={selectedSession}
            session={session}
            campers={campers}
            bunks={bunks}
          />
        </Activity>

        {/* Requests Tab - only mounted for canManage users; non-manage users are redirected away */}
        {canManage && (
          <Activity mode={activeTab === 'requests' ? 'visible' : 'hidden'}>
            {selectedSession && !isNaN(selectedSessionCmId) ? (
              // #1092 — BunkRequestProvider required: CamperDetailsPanel calls
              // useBunkRequestContext() unconditionally. Use selectedSession (not
              // session.cm_id) to match whichever sub-session is active, same as
              // the Friends tab pattern.
              <BunkRequestProvider sessionCmId={selectedSessionCmId}>
                <RequestReviewPanel
                  sessionId={selectedSessionCmId}
                  // Only AG children bundle into the parent's request review.
                  // Embedded sub-sessions (Session 2a, Starter Camp 2) are
                  // independent — they share the parent's start or end date
                  // (which is exactly why date-overlap classified them as
                  // embedded), but they're shorter programs with their own
                  // bunking, not full-duration sub-cabins. AG sessions ARE
                  // full-duration sub-cabins of the parent and stay bundled.
                  relatedSessionIds={
                    selectedSession === session.cm_id.toString()
                      ? agSessions.map((s) => s.cm_id)
                      : []
                  }
                  year={currentYear}
                  sessionName={
                    allSessionsForLookup.find((s) => s.cm_id === selectedSessionCmId)?.name
                  }
                  // #1310 — seed the panel's personMap with in-session campers
                  // we already have, so rows show names on first paint without
                  // a second round-trip. The persons fetch still fires for any
                  // requestee that points outside this session.
                  seedPersons={requestSeedPersons}
                />
              </BunkRequestProvider>
            ) : (
              <LoadingBlock>Loading session data...</LoadingBlock>
            )}
          </Activity>
        )}

        {/* Friends Tab - preserves group selection state */}
        <Activity mode={activeTab === 'friends' ? 'visible' : 'hidden'}>
          {selectedSession && !isNaN(selectedSessionCmId) ? (
            <BunkRequestProvider sessionCmId={selectedSessionCmId}>
              <FriendGroupsView sessionCmId={selectedSessionCmId} />
            </BunkRequestProvider>
          ) : (
            <LoadingBlock>Loading session data...</LoadingBlock>
          )}
        </Activity>
      </div>

      {/* New Scenario Modal (manage permission required) */}
      {/* `canManage` stays a MOUNT gate -- it is a permission, not an open
          flag, and a user without it should not carry the dialog at all. */}
      {canManage && (
        <NewScenarioModal
          isOpen={newScenarioDialog.isOpen}
          nonce={newScenarioDialog.nonce}
          sessionId={session.cm_id}
          onClose={() => newScenarioDialog.close()}
          onScenarioCreated={(scenario) => {
            newScenarioDialog.close()
            toast.success(`Created scenario: ${scenario.name}`)
          }}
        />
      )}

      {/* Scenario Management Modal (manage permission required).
          `canManage` stays a MOUNT gate -- it is a permission, not an open
          flag, and a user without it should not carry the dialog at all.
          `isOpen` drives the fade (kindred#2538). */}
      {canManage && (
        <ScenarioManagementModal
          sessionId={session.cm_id}
          isOpen={showScenarioManagementModal}
          onClose={() => setShowScenarioManagementModal(false)}
        />
      )}

      {/* Clear Assignments Confirmation Dialog */}
      <ClearAssignmentsDialog
        isOpen={showClearDialog}
        onClose={() => setShowClearDialog(false)}
        onConfirm={onClearAssignments}
      />

      {/* Solver Progress Modal */}
      <SolverProgressModal state={solverProgress.state} onClose={solverProgress.close} />

      {/* #1638 — Solver Diagnostics Modal (infeasibility review). The
          `diagnostics &&` gate is the retained-snapshot latch
          (kindred#2529, now useRetainedDialog per kindred#2541): null until
          the first reviewable solve, then kept through the close so the
          mounted dialog can play Modal's 150ms exit fade — nulling the
          payload on close would blank and unmount it on the same frame the
          close fires, which is the bug the hook makes unrepresentable
          (`close()` touches the open flag only). `afterLeave` releases it
          once the fade has actually completed, so the panel does not keep
          re-rendering the full report on every render forever after, and
          re-arming the latch is safe: `open()` always sets a fresh payload.
          Pinned by SessionView.diagnostics.guard.test.ts. */}
      {diagnostics && (
        <SolverDiagnosticsModal
          isOpen={diagnosticsOpen}
          onClose={closeDiagnostics}
          afterLeave={releaseDiagnostics}
          diagnostics={diagnostics}
          sessionCmId={session.cm_id}
          year={currentYear}
        />
      )}
    </div>
  )
}
