/**
 * An adult weekend guest's camper journey in the Women's/Men's Weekend
 * sidebar. The SAME rows and the SAME card the camper record uses: the
 * current year's enrollments — every program, with or without a cabin yet,
 * a 21+ guest's family weekends as a parent included — then the prior years
 * (owner rulings 2026-09-24, kindred#2812; this sidebar used to stop at last
 * year). `compact`, like every sidebar (owner ruling 2026-09-22, late): a
 * family weekend shows its bare title, no subtitle.
 */
import { useCamperJourneyWithCurrentYear } from '../../hooks/camper/useCamperJourneyWithCurrentYear'
import { CampJourneyTimeline } from '../camper/CampJourneyTimeline'
import type { HouseholdJourneyRow } from '../../types/lodging'
import { SeeMembersButton } from './HouseholdJourneyCard'
import { householdYearLinks } from './householdYearLinks'

export function PersonJourneyCard({
  personCmId,
  year,
  title,
  householdYears,
  onSeeMembers,
}: {
  personCmId: number
  year: number
  /** Replaces "Camp Journey" where several adults each have a box (kindred#3648). */
  title?: string | undefined
  /**
   * The card's household record, where this box should offer "See members" on
   * its past Family Camp years (`AdultHistoryCards`). Absent elsewhere.
   */
  householdYears?: HouseholdJourneyRow[] | undefined
  onSeeMembers?: ((row: HouseholdJourneyRow) => void) | undefined
}) {
  const { history, counts, isLoading, error } = useCamperJourneyWithCurrentYear(personCmId, year)
  const links = householdYearLinks(history, householdYears ?? [], year)
  return (
    <div data-testid="person-journey">
      <CampJourneyTimeline
        history={history}
        counts={counts}
        currentYear={year}
        isLoading={isLoading}
        error={error}
        variant="compact"
        {...(title === undefined ? {} : { title })}
        rowAction={(record) => {
          const row = links.get(record)
          return row === undefined ? undefined : (
            <SeeMembersButton
              // Its own padding taken back, so the words start under the cabin's name.
              className="-ml-1.5"
              year={record.year}
              onClick={() => {
                onSeeMembers?.(row)
              }}
            />
          )
        }}
      />
    </div>
  )
}

export default PersonJourneyCard
