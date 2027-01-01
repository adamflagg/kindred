/**
 * CamperCohortsSection - renders "Also from [X]: N campers" rows
 * for school, congregation, and city cohorts.
 *
 * Placement: below demographics (Quick Stats Bar), above Bunking Preferences
 * in CamperDetailsPanel.
 *
 * Each row is a button that opens CohortDrillDownModal listing the matched
 * campers (already gender-scoped + same-session by useCamperCohorts).
 */
import { useMemo } from 'react'
import { Users } from 'lucide-react'
import { useCamperCohorts } from '../hooks/useCamperCohorts'
import { useCohortBunkAssignments } from '../hooks/useCohortBunkAssignments'
import { useCohortRequestRelations } from '../hooks/useCohortRequestRelations'
import { useRetainedDialog } from '../hooks/useRetainedDialog'
import { CohortDrillDownModal, type CohortKind } from './CohortDrillDownModal'
import { KIT_QUIET_LINK_SM } from '../kit/tokens'

const KINDS: CohortKind[] = ['school', 'congregation', 'city']

interface CamperCohortsSectionProps {
  personCmId: number
  sessionCmId: number
  year: number
  /** Source camper's display name (preferred or first), used in modal copy. */
  selfDisplayName: string
  /** When true, shows a "(primary session)" note — for campers enrolled in multiple sessions. */
  hasMultipleEnrollments?: boolean
  /** The scenario the cabins are read from, null for CampMinder. Left out: the one open on this session's board. */
  scenarioId?: string | null
}

export function CamperCohortsSection({
  personCmId,
  sessionCmId,
  year,
  selfDisplayName,
  hasMultipleEnrollments = false,
  scenarioId,
}: CamperCohortsSectionProps) {
  const { cohorts, isLoading } = useCamperCohorts(personCmId, sessionCmId, year)
  const { relations } = useCohortRequestRelations(personCmId, sessionCmId, year)
  // The retained-snapshot pattern, now one hook (kindred#2541): the
  // drill-down must stay mounted through Modal's 150ms leave transition after
  // close, so `close()` clears only the open flag and the last-viewed cohort
  // keeps the content renderable through the fade. `afterLeave` then releases
  // the snapshot — the modal is hookless, but its element tree (an
  // attendees.map) would otherwise re-evaluate on every parent render forever
  // after the first open, only to be discarded by the closed <Transition>.
  //
  // NO `resetWhen`: this section `return null`s while `useCamperCohorts`
  // reloads, so a refetch blip unmounts the dialog and the latched flag
  // re-opens it when the data returns. Long-standing behaviour, ruled
  // 2026-08-22 not to patch ad hoc — closing a drill-down a staffer is
  // reading, on an ordinary blip, is the worse failure. See the hook's
  // docstring for the two answers.
  //
  // `drill.nonce` is deliberately NOT used here. It keys the dialog's
  // CONTENT, and this dialog's content is a whole component that renders its
  // own <Modal> — keying it would remount the fading chrome. There is no
  // state inside it to reset either.
  const drill = useRetainedDialog<CohortKind>()
  const openKind = drill.data

  // Union of every cohort's matched person ids — feeds the bunk lookup so
  // switching between school/congregation/city tabs reuses the same query.
  const allCohortPersonIds = useMemo(() => {
    if (!cohorts) return [] as number[]
    const ids = new Set<number>()
    for (const kind of KINDS) {
      for (const a of cohorts[kind]?.attendees ?? []) ids.add(a.personCmId)
    }
    return [...ids]
  }, [cohorts])

  const { bunkByPerson } = useCohortBunkAssignments(allCohortPersonIds, sessionCmId, year, {
    ...(scenarioId !== undefined && { scenarioId }),
  })

  if (isLoading || !cohorts) return null

  const rows = KINDS.flatMap((kind) => {
    const entry = cohorts[kind]
    return entry && entry.count > 0 ? [{ kind, ...entry }] : []
  })

  if (rows.length === 0) return null

  const openEntry = openKind ? cohorts[openKind] : null

  return (
    <section aria-label="Session cohorts" data-testid="camper-cohorts-section">
      <div className="space-y-1">
        {rows.map((row) => {
          const camperWord = row.count === 1 ? 'camper' : 'campers'
          return (
            <button
              key={row.kind}
              type="button"
              onClick={() => drill.open(row.kind)}
              className={`${KIT_QUIET_LINK_SM} inline-flex w-full items-center gap-1.5 px-1 py-0.5 text-left`}
              data-testid="cohort-row"
              data-cohort-kind={row.kind}
            >
              <Users className="h-3 w-3 flex-shrink-0" />
              <span data-cohort-label={row.label}>
                {`Also from ${row.label}: ${row.count} ${camperWord}`}
              </span>
            </button>
          )
        })}
      </div>

      {hasMultipleEnrollments && (
        <p className="text-muted-foreground/60 mt-0.5 px-1 text-xs">
          Cohorts from this session only
        </p>
      )}

      {openKind && openEntry && (
        <CohortDrillDownModal
          open={drill.isOpen}
          kind={openKind}
          label={openEntry.label}
          selfDisplayName={selfDisplayName}
          allGenders={cohorts.allGenders}
          attendees={openEntry.attendees}
          requestRelations={relations}
          bunkByPerson={bunkByPerson}
          onClose={drill.close}
          afterLeave={drill.afterLeave}
        />
      )}
    </section>
  )
}
