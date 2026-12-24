/**
 * The per-weekend roster, ordered by what needs a decision.
 *
 * Alphabetical order is what a list does. This page groups by attention state
 * so the six parties without a cabin sit above the fifty that are settled,
 * because those six are the whole job. Order within a section is the API's,
 * which is stable and alphabetical.
 *
 * Read-only in this slice.
 */
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { TABLE_LOOK } from '../../kit/tableLooks'
import { EmptyPanel } from '../../kit/States'

import { useDismissOnDeadSpace } from '../../hooks/useDismissOnDeadSpace'
import { usePanelParty } from '../../hooks/usePanelParty'
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import { overlappingPartyKeys } from './boardLayout'
import { FamilyDetailsPanel } from './FamilyDetailsPanel'
import { SwitchButton, SWITCH_WELL } from '../../kit/SwitchButton'
import { ToolbarRow, ToolbarText } from '../../kit/ToolbarParts'
import { HouseholdRosterRow } from './HouseholdRosterRow'
import { partyKey } from './partyKey'
import { attentionSections, indexUnitsByCode, resolvePartyUnit } from './rosterAttention'
import { RosterExportButton } from './RosterExportButton'
import {
  pickedRosterFilters,
  rosterFiltersFor,
  rosterGapNotes,
  toggleRosterFilter,
  type RosterFilterKey,
} from './rosterFilters'
import { hasAnyRequest } from './rosterRequests'

const LOOK = TABLE_LOOK.roster

/**
 * The columns' shares of the width once there is a Requests column, from the
 * owner's mock. Fixed, because the one line of request text can only be cut
 * short in a column whose width its own text does not decide.
 */
const COLUMN_WIDTHS = {
  family: ['w-[38%]', 'w-[17%]', 'w-[30%]', 'w-[15%]'],
  adult: ['w-[33%]', 'w-[20%]', 'w-[30%]', 'w-[17%]'],
} as const

export interface HouseholdRosterTableProps {
  parties: RosterPartyRow[]
  /**
   * The weekend's cabins, so a row can ask whether its own cabin provides
   * what the family requested. Optional: without it every constrained party
   * reports as unverified, which is the honest answer.
   */
  units?: LodgingUnitRow[]
  /** Threads through to `FamilyDetailsPanel`'s medical-narrative fetch (kindred#1996). */
  year: number
  /**
   * The weekend this roster belongs to, so a household enrolled in TWO
   * weekends (kindred#2138) can be told apart from one that merely refetched.
   * Optional and defaulting to 0 for the same reason `LodgingBoard`'s prop
   * of the same name does: most tests render one weekend's roster and never
   * exercise a session change.
   */
  sessionCmId?: number
  /**
   * The weekend's `camp_sessions.session_type`. Only `family` weekends have a
   * roster to export (kindred#2433) — adult weekends enrol individuals rather
   * than households. It also decides which filters are offered and which
   * request marks are drawn. Optional and defaulting to "", which reads as a
   * family weekend, as `LodgingBoard`'s does.
   */
  sessionType?: string
  /**
   * Whether the viewer holds `bunking.manage`. Gates the roster export in the
   * UI as well as at the API, so a read-only viewer is not offered an action
   * whose only outcome is a 403. Named to match `WeekendFriendGroups`, the
   * sibling on this page that already takes the same pair.
   */
  canManage?: boolean
  /** The weekend's name as its title prints it, for the panel's Adult Reg labels (OD-52). */
  weekendName?: string
}

export function HouseholdRosterTable({
  parties,
  units = [],
  year,
  sessionCmId = 0,
  sessionType = '',
  canManage = false,
  weekendName = '',
}: HouseholdRosterTableProps) {
  // A third `FamilyDetailsPanel` callsite (kindred#1996), wired exactly as
  // `LodgingBoard` and `LodgingMap` wire the other two — same `usePanelParty`
  // hook, same `useDismissOnDeadSpace` hookup. The row itself stays
  // chips-only per kindred#1889; this only gives it somewhere to send a
  // click. `panelParty`/`requestClose`/`openParty`/`closePanel` used to be
  // four lines of hand-rolled state and an 11-line comment per surface
  // (kindred#2139) — see `usePanelParty`'s own docstring for the derivation
  // this now shares with `LodgingBoard` and `LodgingMap`.
  const { panelParty, requestClose, openParty, closePanel, requestPanelClose } =
    usePanelParty(parties)

  // OR across whatever is picked (kindred#2251), matching the standard
  // "broaden as you add a chip" reading of a multi-select filter group. An AND
  // reading would frequently show zero rows, since the chips name unrelated
  // things rather than degrees of one.
  //
  // In the URL, as the board's `?closed=` is, so a filtered roster can be
  // linked. A filter picked on one weekend must still not narrow another
  // (kindred#2138): `WeekendRosterPage` drops it, because this table unmounts
  // while another season's roster loads and could not see the change.
  const isAdultWeekend = isAdultSessionType(sessionType)
  const [searchParams, setSearchParams] = useSearchParams()
  const offeredFilters = rosterFiltersFor(isAdultWeekend)
  const pickedFilters = pickedRosterFilters(searchParams, offeredFilters)

  // Who shares a room, by the board's one definition. Over the FULL roster: a
  // family a filter has hidden is still in the cabin.
  const sharingKeys = useMemo(() => overlappingPartyKeys(parties, units), [parties, units])

  // RESET, not filtered (kindred#2138) — the owner's ruling was explicit: a
  // session change closes the panel outright, it does not merely stop
  // rendering it while the selection quietly survives underneath.
  // `usePanelParty`'s own guard only catches a household that drops OUT of
  // `parties`; a household enrolled in two weekends never does that, since
  // `partyKey` (deliberately — see partyKey.ts) carries no session
  // dimension, so the same key still matches after the switch and the panel
  // would keep rendering the PREVIOUS weekend's placement data.
  //
  // This is React's own "storing information from previous renders"
  // pattern: compare this render's prop against the last one seen, and if
  // it moved, correct the state right here in the render body rather than
  // in an Effect. Calling `closePanel` conditionally during render does not
  // add a paint the way an Effect would — React discards this render's
  // output and re-renders synchronously with the corrected state before
  // anything commits, so nobody ever sees the stale mid-render frame.
  //
  // THE YEAR AND THE ID: CampMinder reuses a weekend's id across seasons.
  const weekend = `${String(year)}:${String(sessionCmId)}`
  const [lastWeekend, setLastWeekend] = useState(weekend)
  if (weekend !== lastWeekend) {
    setLastWeekend(weekend)
    closePanel()
  }

  useDismissOnDeadSpace(panelParty !== null, requestPanelClose)

  if (parties.length === 0) {
    return (
      <EmptyPanel
        variant="roster"
        title="No one is enrolled for this weekend."
        detail="Parties appear here once registrations sync from CampMinder."
      />
    )
  }

  const filteredParties =
    pickedFilters.length === 0
      ? parties
      : parties.filter((p) => pickedFilters.some((filter) => filter.matches(p)))

  const unitsByCode = indexUnitsByCode(units)
  const sections = attentionSections(filteredParties, unitsByCode)
  // An untouched adult weekend is 123 parties all in one state; heading that
  // with "Needs a cabin (123)" repeats what the banner already said.
  const showSectionHeads = sections.length > 1
  // No dead column on a weekend where nobody asked for anything. Keyed off the
  // FULL roster, not the filtered one: the column set is a property of the
  // weekend, not of whatever is currently toggled, and letting it flicker in
  // and out as a filter narrows the rows would be a second, unrelated thing
  // changing on every click.
  const showRequests = hasAnyRequest(parties, sessionType)
  const gapNotes = rosterGapNotes(year, pickedFilters)

  const toggleFilter = (key: RosterFilterKey) => {
    // REPLACE, as the tab strip and the board's folded areas do.
    setSearchParams((previous) => toggleRosterFilter(previous, key), { replace: true })
  }

  return (
    <>
      <ToolbarRow variant="roster">
        <div className={SWITCH_WELL['well-wrap']}>
          {offeredFilters.map((filter) => {
            const isSelected = pickedFilters.includes(filter)
            return (
              <SwitchButton
                key={filter.key}
                look="well-icon"
                type="button"
                aria-pressed={isSelected}
                on={isSelected}
                icon={filter.icon}
                onClick={() => {
                  toggleFilter(filter.key)
                }}
              >
                {filter.label}
              </SwitchButton>
            )
          })}
        </div>
        <div className="ml-auto flex items-center gap-3">
          {pickedFilters.length > 0 && (
            <ToolbarText variant="countSm">
              {filteredParties.length} of {parties.length}
            </ToolbarText>
          )}
          {canManage && (
            <RosterExportButton year={year} sessionCmId={sessionCmId} sessionType={sessionType} />
          )}
        </div>
      </ToolbarRow>

      {gapNotes.length > 0 && (
        <div className="mb-3 space-y-1 rounded border border-amber-200 bg-amber-100 p-2 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/50 dark:text-amber-300">
          {gapNotes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      )}

      {filteredParties.length === 0 ? (
        <EmptyPanel
          variant="roster"
          title={
            pickedFilters.some((filter) => filter.key === 'open_to_share')
              ? 'No one matches the selected filters.'
              : 'No one matches the selected housing needs.'
          }
        />
      ) : (
        <div className="dark:bg-card overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm dark:border-stone-700">
          <table className={showRequests ? `${LOOK.table} table-fixed` : LOOK.table}>
            {showRequests && (
              <colgroup>
                {COLUMN_WIDTHS[isAdultWeekend ? 'adult' : 'family'].map((width, index) => (
                  <col key={index} className={width} />
                ))}
              </colgroup>
            )}
            <thead>
              <tr className={LOOK.headRow}>
                <th className={`${LOOK.th} pt-4 pl-3`}>Party</th>
                <th className={`${LOOK.th} pt-4`}>Cabin</th>
                {showRequests && <th className={`${LOOK.th} pt-4`}>Requests</th>}
                <th className={`${LOOK.th} pt-4 pr-3`}>Housing needs</th>
              </tr>
            </thead>

            {sections.map((section) => (
              <tbody key={section.level}>
                {/* ⚠️ THE `unverified` SECTION LOSES ITS HEADING, NOT ITS ROWS,
                    AND THE BAND ITSELF STILL EXISTS. Do not "restore" this
                    heading as an oversight, and do not delete the band behind
                    it — `rosterAttention.ts` still produces `unverified` and it
                    still guards kindred#1982, a resolved `private` with no
                    cabin behind it that must not read as `settled`. Only the
                    display goes, on the owner's 2026-08-27 ruling.

                    UNSECTIONED IN PLACE was the choice, over folding these
                    parties into a neighbour, and the alternative is worth
                    naming because it looks tidier. Folding DOWN into `settled`
                    is the one thing kindred#1982 forbids outright: it would put
                    a party whose fit nobody could check under a heading
                    claiming it was checked, and grow a count staff read as
                    "done". Folding UP into `unplaced` is simply false — these
                    parties have a cabin. Leaving the rows where the order
                    already puts them keeps every remaining heading's count
                    exactly as honest as it was, and any residual misreading
                    (the block sits under the section above it) errs toward
                    MORE attention, which is the opposite of #1982's failure. */}
                {showSectionHeads && section.level !== 'unverified' && (
                  <tr>
                    <th scope="colgroup" colSpan={showRequests ? 4 : 3} className={LOOK.groupCell}>
                      {section.label}
                      <span className="text-muted-foreground ml-2 font-semibold normal-case tabular-nums">
                        {section.parties.length}
                      </span>
                    </th>
                  </tr>
                )}
                {section.parties.map((party) => (
                  // `partyKey`, not a hand-rolled string (kindred#2139): the two
                  // used to disagree on an unresolved household (both ids 0),
                  // where this file's own inline key collapsed two different
                  // households into one React key and `partyKey` did not, by
                  // falling through to `display_name`. No live incidence — see
                  // `partyKey.ts`'s own docstring — but importing `partyKey`
                  // into this file and then hand-rolling a second, weaker
                  // definition beside it was the inconsistency worth fixing.
                  <HouseholdRosterRow
                    key={partyKey(party)}
                    party={party}
                    showRequests={showRequests}
                    unit={resolvePartyUnit(party, unitsByCode)}
                    sharesCabin={sharingKeys.has(partyKey(party))}
                    sessionType={sessionType}
                    onOpen={openParty}
                  />
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}

      {panelParty !== null && (
        <FamilyDetailsPanel
          party={panelParty}
          unit={resolvePartyUnit(panelParty, unitsByCode)}
          parties={parties}
          units={units}
          onOpenParty={openParty}
          year={year}
          requestClose={requestClose}
          onClose={closePanel}
          sessionType={sessionType}
          weekendName={weekendName}
        />
      )}
    </>
  )
}
