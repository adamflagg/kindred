/**
 * The panel's request and needs sections (kindred#2759). A household answers
 * the family share question; an adult weekend guest answers a Jotform. Before
 * this switch both got the household sections, so an adult guest saw an
 * EMPTY "Share request" heading.
 *
 * The adult branch keys on the WEEKEND's type (`isAdultSessionType`) as well
 * as the person grain — never on grain alone.
 *
 * Both panels title the needs section "Housing needs" (owner ruling
 * 2026-10-07): a guest's rows carry their own Registration / Jotform tags now
 * that both sources sit there. `HousingNeedDetails` draws the heading itself,
 * so a section with no rows shows no empty heading.
 */
import type { RosterPartyRow } from '../../types/lodging'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import { BunkingRequestPanel } from './BunkingRequestPanel'
import { HousingNeedDetails } from './HousingNeedDetails'
import { Section } from './PanelSection'
import { ShareRequestPanel } from './ShareRequestPanel'

export interface PartyRequestSectionsProps {
  party: RosterPartyRow
  year: number
  /** 0 for a person-grain party (the API sends 0, never omits it). */
  householdCmId: number
  /**
   * The weekend's `session_type`, read ONLY through `isAdultSessionType` —
   * never inferred from the party's grain. An adult weekend's guest gets the
   * Jotform section and registration-tagged needs.
   */
  sessionType?: string | undefined
}

export function PartyRequestSections({
  party,
  year,
  householdCmId,
  sessionType,
}: PartyRequestSectionsProps) {
  if (party.grain === 'person' && isAdultSessionType(sessionType)) {
    const request = party.bunking_request ?? null
    return (
      <>
        {/* Absent when the payload withholds it (no bunking.manage): no empty heading. */}
        {request !== null && (
          <Section title="Bunking request (Jotform)">
            <BunkingRequestPanel key={party.person_cm_id ?? 0} request={request} />
          </Section>
        )}
        <HousingNeedDetails
          party={party}
          householdCmId={null}
          personCmId={(party.person_cm_id ?? 0) > 0 ? (party.person_cm_id ?? null) : null}
          year={year}
          jotformSays={request?.jotform_says ?? []}
          jotformAccommodation={request?.accommodation ?? null}
          sourceTag="Registration"
          title="Housing needs"
        />
      </>
    )
  }

  // An Adult Reg own card (OD-52): its form asks no share question, so there
  // is no Share request to show, only the needs.
  if (party.adult_reg === true) {
    const isPerson = party.grain === 'person'
    return (
      <HousingNeedDetails
        party={party}
        householdCmId={!isPerson && householdCmId > 0 ? householdCmId : null}
        personCmId={isPerson && (party.person_cm_id ?? 0) > 0 ? (party.person_cm_id ?? null) : null}
        year={year}
        title="Housing needs"
      />
    )
  }

  return (
    <>
      <Section title="Share request">
        <ShareRequestPanel party={party} />
      </Section>

      {/* ONE component now, not two. `AccessibilityFlagList` still serves
          `HouseholdRosterRow`, where 62 rows must not fetch medical; this
          panel shows one household, so its rows carry their own words.
          kindred#2255's section 2 is superseded -- the duplication it
          proposed collapsing behind a click is removed instead. */}
      <HousingNeedDetails
        party={party}
        householdCmId={householdCmId > 0 ? householdCmId : null}
        year={year}
        title="Housing needs"
      />
    </>
  )
}
