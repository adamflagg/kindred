/**
 * The weekend's figures, at the free end of the tab row as summer's are (`AreaFilterBar`; owner, 2026-12-26: "Up
 * beside the tabs"). They stay on every tab of the weekend.
 *
 * The unit is the SPACE, not the spot. A family holds a whole cabin whether
 * or not it fills it, so a cabin sleeping 8 housing a family of 3 leaves
 * five spots no other family can use — counting spots reports comfortable
 * headroom on a weekend that has run out of rooms. Spots still answer
 * whether a PARTICULAR family fits a PARTICULAR cabin, which is the board's
 * question, so they stay on the bar but never lead. (Still rendered as
 * "beds" below — staff say that colloquially, and the code being
 * unambiguous matters more than the label changing; kindred#2582.)
 *
 * The space count is provisional: merging or splitting cabins on the board
 * moves it, which the title on the spaces figure says.
 *
 * THE ROOM IS WHAT THE TABS LEAVE, and that is a budget: two short lines, as tall as a tab. The staff-housing count
 * came out for that reason (2026-09-01). It was not wrong: permanent staff cabins were never the weekend's inventory,
 * and it still shows where staff act on it, in the admin unit list, the unit form's allocation field and the board
 * legend's dashed square. A figure added here costs one of the others.
 *
 * AN ADULT WEEKEND DRAWS DIFFERENT FIGURES IN THE SAME SLOTS (kindred#2765).
 * Every guest is a party of one, so "spaces (N spare / N short)" compares guests
 * against family spaces and reports a shortage on a weekend where guests share,
 * and "beds" is the family-pool bed total nobody plans an adult weekend by. The
 * adult bar shows guests placed and the shared-cabin places — 8 × the open
 * shared cabins, the only fixed denominator — then everyone else as "other
 * lodging": "84 placed", "52 of 240 shared-cabin places", "32 in other lodging".
 */
import { useMemo, type ReactNode } from 'react'

import type { LodgingUnitRow, RosterCountSummary, RosterPartyRow } from '../../types/lodging'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import { WEEKEND_SETUP_PATH, setupUnitsPath } from '../../config/weekendSetup'
import { TabRowFigure, TabRowFigures, TabRowNoteLink, TabRowTodo } from '../../kit/TabRowFigures'
import { Tooltip } from '../../kit/Tooltip'
import { ADULT_SHARED_CABIN_GUESTS, adultLodgingTally } from './adultCapacity'

export interface WeekendStatsBarProps {
  counts: RosterCountSummary
  spotsNeeded: number
  /**
   * Family spaces whose capacity nobody has recorded. NOT
   * `counts.units_capacity_unknown`: that asks about the planning inventory,
   * which keeps a cabin held back this weekend because it returns next
   * weekend. This one asks what a family could be put in RIGHT NOW, which is
   * the reading that matches the bed count beside it. See
   * `countUnmeasuredSpaces`.
   */
  spacesUnmeasured: number
  /** The codes of the cabins behind that count, for the link to Setup (`cabinsWithoutSleeps`). */
  unmeasuredCabins?: string[]
  /**
   * How a path in Setup is written from this page (it keeps the season). Given only to staff who may open Setup: each
   * note is then a link to the place where it is fixed (owner, 2026-12-26). Without it the notes are plain words.
   */
  setupLink?: ((path: string) => string) | undefined
  /**
   * The cabin-weekend attribution chip (kindred#2648 UI half), among the figures: it is a figure, not an action (Q1,
   * decided 2026-08-31). Compare and Push write-ins are actions, and sit in the page header as summer's do.
   */
  attributionChip?: ReactNode
  /**
   * The weekend's `session_type` (kindred#2765), read ONLY through
   * `isAdultSessionType`. `''` (the default) is a family weekend.
   */
  sessionType?: string
  /** The roster's parties and units — read on an adult weekend only, by `adultLodgingTally`. */
  parties?: RosterPartyRow[]
  units?: LodgingUnitRow[]
  /** The amber words were pressed: show who still needs a cabin. */
  onShowUnplaced?: () => void
}

const NO_PARTIES: RosterPartyRow[] = []
const NO_UNITS: LodgingUnitRow[] = []
const NO_CABINS: string[] = []
const NOTHING = () => {}

/** How the spaces compare with the families, in words. */
function spareWords(spare: number): string {
  if (spare < 0) return `${String(-spare)} short`
  return spare === 0 ? 'none to spare' : `${String(spare)} to spare`
}

export function WeekendStatsBar({
  counts,
  spotsNeeded,
  spacesUnmeasured,
  unmeasuredCabins = NO_CABINS,
  setupLink,
  attributionChip,
  sessionType = '',
  parties = NO_PARTIES,
  units = NO_UNITS,
  onShowUnplaced = NOTHING,
}: WeekendStatsBarProps) {
  const isAdult = isAdultSessionType(sessionType)
  const adult = useMemo(
    () => (isAdult ? adultLodgingTally(parties, units) : null),
    [isAdult, parties, units]
  )
  const partiesTotal = counts.parties_total ?? 0
  const partiesAssigned = counts.parties_assigned ?? 0
  const partiesUnassigned = counts.parties_unassigned ?? 0
  const spaces = counts.units_family_available ?? 0
  const spaceWord = spaces === 1 ? 'space' : 'spaces'
  const unitsTotal = counts.units_total ?? 0
  const spots = counts.spots_family_available ?? 0

  // Registry state, not an alarm: a note true of every cabin describes the registry rather than warning about it.
  const notes: Array<{ words: string; fixedIn: string }> = []
  if (adult === null && spacesUnmeasured > 0)
    notes.push({
      words: `${String(spacesUnmeasured)} space${spacesUnmeasured === 1 ? '' : 's'} not measured`,
      fixedIn: setupUnitsPath(unmeasuredCabins),
    })
  const unconfirmed = counts.units_unconfirmed ?? 0
  if (unconfirmed > 0) {
    notes.push({
      words:
        unconfirmed >= unitsTotal && unitsTotal > 0
          ? 'No cabin amenities confirmed yet'
          : `${String(unconfirmed)} of ${String(unitsTotal)} cabins ${unconfirmed === 1 ? 'has' : 'have'} unconfirmed amenities`,
      fixedIn: setupUnitsPath([]),
    })
  }
  const unresolvedAliases = counts.unresolved_aliases ?? 0
  if (unresolvedAliases > 0)
    notes.push({
      words:
        unresolvedAliases === 1
          ? '1 cabin name needs mapping'
          : `${String(unresolvedAliases)} cabin names need mapping`,
      fixedIn: `${WEEKEND_SETUP_PATH}/unresolved`,
    })
  const missingAllocation = counts.units_missing_allocation ?? 0
  if (missingAllocation > 0)
    notes.push({
      words:
        missingAllocation === 1
          ? '1 cabin has no allocation default'
          : `${String(missingAllocation)} cabins have no allocation default`,
      fixedIn: setupUnitsPath([]),
    })

  return (
    <TabRowFigures>
      {adult !== null ? (
        <>
          <TabRowFigure>
            <b>{adult.placed}</b> placed
          </TabRowFigure>
          <TabRowFigure>
            <b>{adult.sharedGuests}</b> of{' '}
            <Tooltip
              content={`Up to ${String(ADULT_SHARED_CABIN_GUESTS)} guests in each shared cabin open this weekend`}
              aria-label={`${String(adult.sharedPlaces)} shared-cabin places`}
            >
              <b>{adult.sharedPlaces}</b>
            </Tooltip>{' '}
            shared-cabin places
          </TabRowFigure>
          <TabRowFigure>
            <b>{adult.otherGuests}</b> in other lodging
          </TabRowFigure>
        </>
      ) : (
        <>
          <TabRowFigure>
            <b>{partiesAssigned}</b> of <b>{partiesTotal}</b> placed
          </TabRowFigure>
          <TabRowFigure>
            {/* A `Tooltip`, not a `title`: staff on a tablet can read why the count moves (kindred#2177). Its label
                names the unit, because the word beside it is outside the button. */}
            <Tooltip
              content="Merging or splitting cabins on the board changes this count"
              aria-label={`${String(spaces)} ${spaceWord}`}
            >
              <b>{spaces}</b>
            </Tooltip>{' '}
            {spaceWord}, {spareWords(spaces - partiesTotal)}
          </TabRowFigure>
          {/* Beds answer "does this family fit this cabin", the board's question. Present, never leading. */}
          <TabRowFigure>
            <b>{spotsNeeded}</b> of <b>{spots}</b> beds
          </TabRowFigure>
        </>
      )}
      <TabRowTodo
        count={partiesUnassigned}
        one="needs a cabin"
        many="need a cabin"
        onClick={onShowUnplaced}
      />
      {attributionChip}
      {notes.length > 0 && (
        <TabRowFigure small>
          {setupLink === undefined
            ? notes.map((note) => note.words).join(', ')
            : notes.map((note) => (
                <TabRowNoteLink key={note.words} to={setupLink(note.fixedIn)}>
                  {note.words}
                </TabRowNoteLink>
              ))}
        </TabRowFigure>
      )}
    </TabRowFigures>
  )
}
