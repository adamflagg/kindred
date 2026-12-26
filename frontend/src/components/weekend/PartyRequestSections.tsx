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
 * that both sources sit there. `HousingNeedDetails` draws the section itself,
 * so one with no rows shows no empty heading.
 */
import { BedDouble, MessageSquareQuote } from 'lucide-react'
import type { ReactNode } from 'react'

import type { BunkingRequest, RosterPartyRow } from '../../types/lodging'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import { AllergiesAndDiet } from './AllergiesAndDiet'
import { filerName } from './bunkingRequest'
import { BunkingRequestPanel } from './BunkingRequestPanel'
import { HousingNeedDetails, type AdultRegWordsSource } from './HousingNeedDetails'
import { namedAdults } from './householdIdentity'
import { PanelFold } from './PanelFold'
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

/** The party's Adult Reg adults whose own words to read (OD-52). */
function adultRegSources(party: RosterPartyRow): AdultRegWordsSource[] {
  return namedAdults(party).flatMap((adult) =>
    adult.adult_reg === true && (adult.person_cm_id ?? 0) > 0
      ? [{ personCmId: adult.person_cm_id ?? 0, name: adult.display_name ?? '' }]
      : []
  )
}

/** The needs section's band, for every weekend panel that has needs to show. */
export function HousingNeedsFold({ children }: { children: ReactNode }) {
  return (
    <PanelFold title="Housing needs" icon={BedDouble} tone="stone">
      {children}
    </PanelFold>
  )
}

const needsFold = (rows: ReactNode) => <HousingNeedsFold>{rows}</HousingNeedsFold>

/**
 * What someone wrote on their Jotform, for a guest or for a write-in linked to a filing. A write-in can
 * stand for several people with a form each: then each one's request is under their own name (owner,
 * 2026-12-26), as a guest's is, instead of read as one person changing their mind.
 */
export function BunkingRequestFold({
  subject,
  request,
}: {
  /** Whose it is: the request opens expanded for each. */
  subject: string
  request: BunkingRequest
}) {
  const people = request.people ?? []
  return (
    <PanelFold title="Bunking request (Jotform)" icon={MessageSquareQuote} tone="amber">
      {people.length > 0 ? (
        <div className="divide-border flex flex-col gap-3 divide-y">
          {people.map((person, index) => (
            <div
              key={`${subject}:${String(index)}`}
              data-testid="bunking-request-person"
              className="flex flex-col gap-2 not-last:pb-3"
            >
              <span className="text-foreground text-sm font-semibold break-words">
                {filerName(person.name)}
              </span>{' '}
              <BunkingRequestPanel request={person.request} />
            </div>
          ))}
        </div>
      ) : (
        <BunkingRequestPanel key={subject} request={request} />
      )}
    </PanelFold>
  )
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
          <BunkingRequestFold subject={String(party.person_cm_id ?? 0)} request={request} />
        )}
        <HousingNeedDetails
          party={party}
          householdCmId={null}
          personCmId={(party.person_cm_id ?? 0) > 0 ? (party.person_cm_id ?? null) : null}
          year={year}
          jotformSays={request?.jotform_says ?? []}
          jotformAccommodation={request?.accommodation ?? null}
          sourceTag="Registration"
          frame={needsFold}
        />
      </>
    )
  }

  // An Adult Reg own card (OD-52): its form asks no share question, so there
  // is no Share request to show, only the needs. Its words are the adults'
  // OWN, read by person -- never the household medical row, which holds the
  // household's Family Camp answer (blank, or a grandchild's from another
  // weekend). A lone adult reads as a lone adult-weekend guest does; an
  // adults-only household names each adult's words.
  if (party.adult_reg === true) {
    const isPerson = party.grain === 'person'
    return (
      <HousingNeedDetails
        party={party}
        householdCmId={null}
        personCmId={isPerson && (party.person_cm_id ?? 0) > 0 ? (party.person_cm_id ?? null) : null}
        adultRegWords={isPerson ? undefined : adultRegSources(party)}
        year={year}
        frame={needsFold}
      />
    )
  }

  return (
    <>
      <PanelFold title="Share request" icon={MessageSquareQuote} tone="amber">
        <ShareRequestPanel
          party={party}
          anythingElse={party.share?.anything_else}
          additionalAdults={party.share?.additional_adults}
        />
      </PanelFold>

      {/* ONE component now, not two. `HouseholdRosterRow` draws icons, because
          62 rows must not fetch medical; this panel shows one household, so
          its rows carry their own words.
          kindred#2255's section 2 is superseded -- the duplication it
          proposed collapsing behind a click is removed instead. */}
      {/* A joined Adult Reg adult's needs OR into this card, so their own
          words print beside the family's, named (OD-52). */}
      <HousingNeedDetails
        party={party}
        householdCmId={householdCmId > 0 ? householdCmId : null}
        adultRegWords={adultRegSources(party)}
        year={year}
        frame={needsFold}
      />
      {householdCmId > 0 && <AllergiesAndDiet householdCmId={householdCmId} year={year} />}
    </>
  )
}
