/**
 * An Adult Reg adult's own journey in Family Camp's side panel: a lone adult's (`AdultJourneySection`),
 * or one per adult on a card shared by Adult Reg adults and no one else (`AdultJourneySections`,
 * kindred#3648). The household's history reads Family Camp only, so it said "none" under a returning
 * couple.
 *
 * The rows are the camper record's own (`useCamperJourneyWithCurrentYear`, kindred#2812): every program,
 * the current year with or without a cabin yet, a 21+ adult's family weekends as a parent included.
 */
import { useState } from 'react'

import { useCamperJourneyWithCurrentYear } from '../../hooks/camper/useCamperJourneyWithCurrentYear'
import { useHouseholdJourney } from '../../hooks/useWeekendRoster'
import type { HouseholdJourneyRow, PartyAdultRow } from '../../types/lodging'
import { journeyCountLabel } from '../../utils/journeyCountLabel'
import { journeyRowsFromHistory } from '../camper/journeyRowModel'
import { CampJourneySection } from '../camper/PersonPanelParts'
import { SeeMembersButton } from './HouseholdHistorySection'
import { HouseholdYearMembersModal } from './HouseholdYearMembersModal'
import { householdYearLinks } from './householdYearLinks'

export function AdultJourneySection({
  personCmId,
  year,
  name,
  householdYears = [],
  onSeeMembers,
}: {
  personCmId: number
  year: number
  /** Heads the section where several adults each have one, and brings its count line with it. */
  name?: string
  /** The card's household record: "See members" goes on the past Family Camp years this adult attended. */
  householdYears?: HouseholdJourneyRow[] | undefined
  onSeeMembers?: (row: HouseholdJourneyRow) => void
}) {
  const { history, counts, isLoading, error, refreshFailed, retry } =
    useCamperJourneyWithCurrentYear(personCmId, year)
  const [open, setOpen] = useState(true)
  const links = householdYearLinks(history, householdYears, year)
  const rows = journeyRowsFromHistory(history, year).map((row, index) => {
    const record = history[index]
    const members = record === undefined ? undefined : links.get(record)
    if (members === undefined) return row
    return {
      ...row,
      // Under the cabin's name, with its own padding taken back so the words start there (owner,
      // 2026-12-23). These rows print the whole weekend's name, so the line has no room for it.
      action: (
        <SeeMembersButton
          className="-ml-1.5"
          year={row.year}
          onClick={() => {
            onSeeMembers?.(members)
          }}
        />
      ),
    }
  })
  return (
    <CampJourneySection
      {...(name === undefined
        ? {}
        : {
            title: `${name}'s journey`,
            countLine: journeyCountLabel(counts),
            // Each adult on the card keeps their section, so none looks forgotten.
            emptyText: 'First year at camp!',
          })}
      testId="person-journey"
      rows={rows}
      isLoading={isLoading}
      error={error}
      refreshFailed={refreshFailed}
      onRetry={retry}
      note={rows.length > 0 ? rows.length : undefined}
      open={open}
      onToggle={() => {
        setOpen((value) => !value)
      }}
    />
  )
}

/**
 * The household record is read once for the card. While it loads, or if it fails, the journeys still
 * draw, only without the links.
 */
export function AdultJourneySections({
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
        <AdultJourneySection
          key={adult.person_cm_id}
          personCmId={adult.person_cm_id ?? 0}
          year={year}
          name={adult.display_name ?? ''}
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
