/**
 * The scenario line of one weekend, with its two dialogs.
 *
 * The line is summer's own (`ScenarioLine`): the same menu with CampMinder first
 * and "+ New Scenario" last, the same `bunking.manage` gate. See CLAUDE.md §4,
 * "Family Camp Models Summer".
 *
 * `POST /api/scenarios` is program-aware server-side now (kindred#2021):
 * weekend copies read `lodging_assignments` / `lodging_assignments_draft`
 * through `LodgingWriteService`, exactly as summer's copy reads
 * `bunk_assignments` / `bunk_assignments_draft`. `NewScenarioModal` is
 * therefore rendered with its DEFAULTS here — both copy choices on offer,
 * same as summer — with `emptyLabel` the one deliberate wording divergence
 * CLAUDE.md §4 permits (a weekend has no bunks to start empty). Before this,
 * both radios had to be hidden and a second endpoint
 * (`copyPlacementsFromMirror` / `SeedScenarioNotice`) papered over the gap;
 * both are retired now that creation itself can copy.
 */
import { useState } from 'react'
import { toast } from '../../kit/toast'

import NewScenarioModal from '../NewScenarioModal'
import ScenarioManagementModal from '../ScenarioManagementModal'
import { ScenarioLine } from '../ScenarioLine'
import { useScenario } from '../../hooks/useScenario'
import { useRetainedDialog } from '../../hooks/useRetainedDialog'
import { partyNoun } from './partyNoun'

/** The one deliberate wording divergence from summer (CLAUDE.md §4). */
const EMPTY_LABEL = 'Start with an empty plan'

export interface WeekendScenarioPickerProps {
  /** The weekend on screen. Scenarios are per-session. */
  sessionCmId: number
  /** `bunking.manage` — what the lodging_* write rules gate on. */
  canManage: boolean
  /** The selection scoped to THIS weekend; `''` is the mirror. */
  scenario: string
  /** The weekend's `session_type`: who a skipped copy names, guest or family. */
  sessionType?: string
}

export function WeekendScenarioPicker({
  sessionCmId,
  canManage,
  scenario,
  sessionType = '',
}: WeekendScenarioPickerProps) {
  const { currentScenario, scenarios, selectScenario, isLoading, loadError, reloadScenarios } =
    useScenario()
  // kindred#2538: always-mounted so ui/Modal's 150ms leave can play.
  // <true> rather than <void>: this dialog retains no payload, but eslint's
  // @typescript-eslint/no-invalid-void-type bans a void type argument, and
  // tsc alone does not -- kindred#2549's review flagged that the hook cannot
  // express the no-snapshot variant, and this is the shape of that gap. The
  // literal is inert; only isOpen and nonce are read.
  const newDialog = useRetainedDialog<true>()
  const [showManageModal, setShowManageModal] = useState(false)

  // Read from the SCOPED value, not from `currentScenario` directly: a
  // selection belonging to another weekend must not badge this one as a draft.
  const active = scenario === '' ? null : currentScenario

  return (
    <>
      {/* No Compare here: Compare with CampMinder is a button of the band. */}
      <ScenarioLine
        menuLabel="Scenario"
        active={active}
        scenarios={scenarios}
        canManage={canManage}
        disabled={isLoading}
        failed={Boolean(loadError)}
        onRetry={reloadScenarios}
        onSelect={selectScenario}
        onNew={() => {
          newDialog.open(true)
        }}
        onManage={() => {
          setShowManageModal(true)
        }}
      />

      {/* `canManage` stays a MOUNT gate -- a permission, not an open flag.
          `isOpen` drives the fade (kindred#2538). */}
      {canManage && (
        <ScenarioManagementModal
          sessionId={sessionCmId}
          emptyLabel={EMPTY_LABEL}
          isOpen={showManageModal}
          onClose={() => {
            setShowManageModal(false)
          }}
        />
      )}

      {/* Unconditional: kindred#2538 keeps this mounted so the exit fade can
          play, with `isOpen` driving it instead of the mount. */}
      <NewScenarioModal
        isOpen={newDialog.isOpen}
        nonce={newDialog.nonce}
        sessionId={sessionCmId}
        emptyLabel={EMPTY_LABEL}
        onClose={() => {
          newDialog.close()
        }}
        onScenarioCreated={(created) => {
          // The create call already did the copy server-side (kindred#2021)
          // — nothing left to do here but close and report, matching
          // summer's own "+ New Scenario" flow (SessionView.tsx).
          newDialog.close()
          // copy_skipped names a mirror/source row whose party or unit no
          // longer resolves — surfaced so staff don't discover fewer
          // families than expected with no explanation. Undefined for a
          // blank creation and always for summer (its copy loop doesn't
          // count skips), so only a truthy count changes the wording.
          toast.success(
            created.copy_skipped
              ? `Created scenario: ${created.name}. Skipped ${String(created.copy_skipped)} — the ${partyNoun(sessionType)} or cabin no longer resolves.`
              : `Created scenario: ${created.name}`
          )
        }}
      />
    </>
  )
}
