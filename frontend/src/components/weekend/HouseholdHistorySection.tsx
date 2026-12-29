/**
 * A household's year-over-year Family Camp record in the side panel (kindred#2073), in the journey
 * section every side panel shares (kindred#2756): one line a season, "See members" at its end.
 *
 * ★ HOUSEHOLD GRAIN, NOT CAMPER GRAIN. A household's party changes composition year to year (children
 * age out, adults change), so each season's members are that year's own, and the "See members" dialog is
 * handed one year's row and nothing else.
 *
 * ★ AN EMPTY HOUSING CELL IS NOT MISSING DATA. The same blank means three different things, and the
 * server tells them apart (`HousingState`):
 *
 *   * `placed`     — the staff-written cabin string.
 *   * `unknown`    — the year recorded no cabin for ANYBODY, as in all of 2017-2021. Nothing can be said.
 *   * `not_placed` — the year recorded cabins for other households and none for this one. On the season
 *                    being worked that is a genuine to-do ("not yet placed"); on a past season it is a
 *                    hole in this family's record ("no cabin on file").
 *
 * Those last two are deliberately different words for different facts.
 *
 * THE NAME COMES FROM THE SERVER AND NOWHERE ELSE (kindred#3007): `family_name` is derived once, in
 * `bunking/households/family_name.py`, over every year shown. Do not write a second derivation here.
 */
import { useState } from 'react'

import { useHouseholdJourney } from '../../hooks/useWeekendRoster'
import { KIT_LINK_SM } from '../../kit/tokens'
import type { TimelineRow } from '../../kit/Timeline'
import type { HouseholdJourneyRow } from '../../types/lodging'
import { seasonNamer } from '../../utils/sessionName'
import { CampJourneySection } from '../camper/PersonPanelParts'
import { HouseholdYearMembersModal } from './HouseholdYearMembersModal'
import { journeyMemberCount } from './householdYearLinks'

export interface HouseholdHistorySectionProps {
  /** `null` for a party with no household to look up: nothing is drawn and nothing is fetched. */
  householdCmId: number | null
  /** The season being worked. It separates a to-do ("not yet placed") from a hole in the record. */
  currentYear: number
}

/** The link to one year's members; also drawn in each adult's own journey (`AdultJourneySections`). */
export function SeeMembersButton({
  year,
  onClick,
  className,
}: {
  year: number
  onClick: () => void
  /** Placement only: its own padding taken back, on the side its words line up with. */
  className: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`See members for ${String(year)}`}
      className={`${KIT_LINK_SM} ${className} flex-shrink-0`}
    >
      See members
    </button>
  )
}

function noCabinWords(row: HouseholdJourneyRow, currentYear: number): string {
  if (row.housing !== 'not_placed') return 'Housing unknown'
  return (row.year ?? 0) >= currentYear ? 'Not yet placed' : 'No cabin on file'
}

interface Housing {
  cabin: string
  recorded: string
  weekends: string
}

/**
 * The lines one season draws. One, unless its weekends were housed in two or more different cabins
 * (kindred#2775, 2026 onward): then one per distinct cabin, each with only its own weekends.
 *
 * ⚠️ ONE CABIN, RENDERED ONCE. There is deliberately no cabin against each weekend: a
 * `family_camp_registrations` row holds a single string for the year, and repeating it per weekend is the
 * fan-out that manufactured false multi-family occupancies in the phase-C shareability analysis.
 *
 * The weekends are the family `tiny` form ("FC1 · FC4", kindred#2393), in the season's order; two that would
 * read the same are written out longer (#2790). Blank when none is knowable, which is not a household that
 * attended none.
 */
function housings(row: HouseholdJourneyRow): Housing[] {
  const sessions = row.sessions ?? []
  const weekend = (name = '') => ({ name, session_type: 'family' })
  const namer = seasonNamer(
    sessions.map((session) => weekend(session.name)),
    'tiny',
    row.year ?? 0
  )
  const tiny = (name: string | undefined) => namer(weekend(name))
  const perWeekend = row.weekend_cabins ?? []
  const distinct = [...new Set(perWeekend.map((entry) => entry.cabin_name ?? ''))]
  if (distinct.length < 2) {
    return [
      {
        cabin: row.cabin_name ?? '',
        recorded: (row.cabin_name_raw ?? '').trim(),
        weekends: sessions.map((session) => tiny(session.name)).join(' · '),
      },
    ]
  }
  return distinct.map((cabin) => {
    const own = perWeekend.filter((entry) => (entry.cabin_name ?? '') === cabin)
    return {
      cabin,
      recorded: own.map((entry) => (entry.cabin_name_raw ?? '').trim()).find(Boolean) ?? '',
      weekends: own
        .map((entry) =>
          tiny(sessions.find((session) => session.session_cm_id === entry.session_cm_id)?.name)
        )
        .join(' · '),
    }
  })
}

function historyRows(
  years: HouseholdJourneyRow[],
  currentYear: number,
  onSeeMembers: (row: HouseholdJourneyRow) => void
): TimelineRow[] {
  return years.flatMap((row) => {
    const year = row.year ?? 0
    const placed = row.housing === 'placed'
    return housings(row).map(({ cabin, recorded, weekends }, index): TimelineRow => ({
      key: `${String(year)}-${String(index)}`,
      year,
      showYear: index === 0,
      isCurrentYear: year === currentYear,
      session: weekends,
      subtitle: undefined,
      cabin: placed ? cabin : undefined,
      noCabin: placed ? undefined : noCabinWords(row, currentYear),
      // kindred#2253: a unit name with a wing or room suffix loses exactly that to an ellipsis.
      wrapCabin: true,
      // kindred#2332. `cabin_name` is the unit's present-day name; what was typed that season is offered
      // only where the two disagree, or the hover would repeat most names back.
      cabinRecorded: placed && recorded !== '' && recorded !== cabin ? recorded : undefined,
      status: undefined,
      showNow: false,
      // The members are the season's, so once a season; and never a link onto an empty list.
      ...(index === 0 && journeyMemberCount(row) > 0
        ? {
            endAction: (
              <SeeMembersButton
                className="-mr-1.5"
                year={year}
                onClick={() => {
                  onSeeMembers(row)
                }}
              />
            ),
          }
        : {}),
    }))
  })
}

export function HouseholdHistorySection({
  householdCmId,
  currentYear,
}: HouseholdHistorySectionProps) {
  const { data, isLoading, error, isRefetchError, refetch } = useHouseholdJourney(householdCmId)
  const [open, setOpen] = useState(true)
  const [openRow, setOpenRow] = useState<HouseholdJourneyRow | null>(null)

  if (householdCmId === null) return null

  const years = data?.years ?? []

  return (
    <>
      <CampJourneySection
        title="Family Camp history"
        testId="household-journey"
        emptyText="No family camp history on file"
        rows={historyRows(years, currentYear, setOpenRow)}
        isLoading={isLoading}
        error={isRefetchError ? null : error}
        refreshFailed={isRefetchError}
        onRetry={() => void refetch()}
        // No badge until there is a record: "0" over a spinner calls a returning family a first-timer.
        note={years.length > 0 ? years.length : undefined}
        open={open}
        onToggle={() => {
          setOpen((value) => !value)
        }}
      />
      <HouseholdYearMembersModal
        isOpen={openRow !== null}
        onClose={() => {
          setOpenRow(null)
        }}
        row={openRow}
        familyLabel={data?.family_name ?? ''}
      />
    </>
  )
}
