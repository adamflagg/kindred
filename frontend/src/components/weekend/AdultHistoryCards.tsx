/**
 * The history on a card shared by Adult Reg adults and no one else
 * (kindred#3648): each adult's own journey box, with the household box's
 * "See members" on the past Family Camp years that adult attended. The
 * household record is read once for the card. While it loads, or if it fails,
 * the boxes still draw, only without the links.
 */
import { useState } from 'react'

import { useHouseholdJourney } from '../../hooks/useWeekendRoster'
import type { HouseholdJourneyRow, PartyAdultRow } from '../../types/lodging'
import { HouseholdYearMembersModal } from './HouseholdYearMembersModal'
import { PersonJourneyCard } from './PersonJourneyCard'

export function AdultHistoryCards({
  adults,
  householdCmId,
  year,
}: {
  adults: PartyAdultRow[]
  householdCmId: number | null
  year: number
}) {
  const { data } = useHouseholdJourney(householdCmId)
  const [openRow, setOpenRow] = useState<HouseholdJourneyRow | null>(null)

  return (
    <>
      {adults.map((adult) => (
        <PersonJourneyCard
          key={adult.person_cm_id}
          personCmId={adult.person_cm_id as number}
          year={year}
          title={adult.display_name}
          householdYears={data?.years}
          onSeeMembers={setOpenRow}
        />
      ))}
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
