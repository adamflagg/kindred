/**
 * An adult weekend guest's side panel (kindred#2754, owner's ruling of 2026-12-23).
 *
 * It wears the summer camper panel's frame, so staff learn one panel: `SlideOverPanel`, the forest head,
 * a strip of quick facts, folding sections and the same footer (`camper/PersonPanelParts`).
 *
 * `FamilyDetailsPanel` picks between this and the Family Camp panel, on the WEEKEND's type.
 */
import { Home, MapPin, Repeat, Star, TreePine, Users } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'

import { useCamperJourneyWithCurrentYear } from '../../hooks/camper/useCamperJourneyWithCurrentYear'
import { PanelFact, PanelFactStrip } from '../../kit/PanelHead'
import { SlideOverPanel } from '../../kit/SlideOverPanel'
import { KIT_LINK_NAME } from '../../kit/tokens'
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { displayCampMinderAge } from '../../utils/age'
import { formatGenderFull, normalizeGender } from '../../utils/genderUtils'
import { EMPTY_JOURNEY_COUNTS, journeyCountLabel } from '../../utils/journeyCountLabel'
import { journeyRowsFromHistory } from '../camper/journeyRowModel'
import { CampJourneySection, PersonPanelFooter, PersonPanelHead } from '../camper/PersonPanelParts'
import { CamperAlertSection } from '../CamperAlertSection'
import { cabinMates, type CabinMates } from './cabinMates'
import { PanelFold } from './PanelFold'
import { partyKey } from './partyKey'
import { PartyRequestSections } from './PartyRequestSections'
import { cabinFitAlerts } from './rosterAttention'

export interface GuestDetailsPanelProps {
  party: RosterPartyRow
  /** Everyone on the weekend, in the plan being viewed: who else is in the cabin comes from here. */
  parties: RosterPartyRow[]
  /** The cabin the guest is in, when one resolves, for the fit check. */
  unit: LodgingUnitRow | undefined
  units: LodgingUnitRow[]
  year: number
  sessionType: string | undefined
  /** Parent-driven animated close, as the summer board does. */
  requestClose?: boolean
  onClose: () => void
  /** See `FamilyDetailsPanelProps.backdropInteractive`. */
  backdropInteractive?: boolean
  notesSlot?: ReactNode
  /** Opens a cabin-mate's panel in place of this one. */
  onOpenParty: (party: RosterPartyRow) => void
}

/** `41`, or `null` for an age CampMinder does not hold (it sends 0 for some). */
function guestAge(party: RosterPartyRow): string | null {
  const age = party.adults?.[0]?.age ?? 0
  return age > 0 ? displayCampMinderAge(age) : null
}

function CabinMatesSection({
  mates,
  onOpenParty,
}: {
  mates: CabinMates
  onOpenParty: (party: RosterPartyRow) => void
}) {
  const { cabin, guests, writeIns, people } = mates
  if (people === 0) {
    return (
      <PanelFold title={`In ${cabin}`} icon={Users} tone="pink">
        <p className="text-muted-foreground text-sm">{`No one else is in ${cabin}.`}</p>
      </PanelFold>
    )
  }
  return (
    <PanelFold title={`Sharing ${cabin}`} icon={Users} tone="pink" note={people}>
      <div data-testid="cabin-mates" className="grid grid-cols-2 gap-x-4 gap-y-1.5">
        {guests.map((mate) => {
          const age = guestAge(mate)
          return (
            <div key={partyKey(mate)} className="flex min-w-0 items-baseline gap-1">
              <button
                type="button"
                onClick={() => {
                  onOpenParty(mate)
                }}
                title={mate.display_name}
                className={`${KIT_LINK_NAME} min-w-0 truncate text-left`}
              >
                {mate.display_name}
              </button>
              {age !== null && (
                <span className="text-muted-foreground flex-shrink-0 text-xs">{`· ${age}`}</span>
              )}
            </div>
          )
        })}
        {writeIns.map((writeIn, index) => (
          <div key={`write-in-${String(index)}`} className="flex min-w-0 items-baseline gap-1">
            <span
              title={writeIn.name}
              className="text-foreground min-w-0 truncate text-sm font-medium"
            >
              {writeIn.name}
            </span>
            {writeIn.people > 1 && (
              <span className="text-muted-foreground flex-shrink-0 text-xs">
                {`· ${String(writeIn.people)} people`}
              </span>
            )}
          </div>
        ))}
      </div>
    </PanelFold>
  )
}

export function GuestDetailsPanel({
  party,
  parties,
  unit,
  units,
  year,
  sessionType,
  requestClose = false,
  onClose,
  backdropInteractive = false,
  notesSlot,
  onOpenParty,
}: GuestDetailsPanelProps) {
  // Kept from one guest to the next, as the other sections' folds are: the panel updates in place.
  const [journeyOpen, setJourneyOpen] = useState(true)

  const personCmId = party.person_cm_id ?? 0
  const journey = useCamperJourneyWithCurrentYear(personCmId, year)
  const journeyRows = journeyRowsFromHistory(journey.history, year)
  const mates = useMemo(() => cabinMates(party, parties, units), [party, parties, units])

  const person = party.guest
  const firstName = person?.first_name ?? ''
  const gender = person?.gender ?? ''
  const homeCity = person?.home_city ?? ''
  const facts = [
    // Only an answer: `formatGenderFull` calls a blank, and the "Other" the sync stores for CampMinder's
    // "Undefined", Non-Binary.
    gender === normalizeGender(gender) ? formatGenderFull(gender) : '',
    person?.pronouns ?? '',
    guestAge(party) ?? '',
  ].filter((fact) => fact !== '')

  // Every returning guest has a count coming. Until it is here its words hold the place, unseen, so the
  // strip does not grow a line under the reader. The rows that land first carry this year alone.
  const weekends = journey.isLoading ? 0 : journey.counts.adultWeekends
  const isReturning = party.is_returning === true

  // The guest's own ROOM and the part of camp, as `FamilyDetailsPanel` words them, both from the plan
  // being viewed. `mates.cabin` is the whole building's card when a building is drawn as one: right for
  // who shares it, but it does not say which room.
  const unitName = party.unit_name ?? ''
  const areaName = unit?.area_name ?? ''

  return (
    <SlideOverPanel
      identity={partyKey(party)}
      testId="guest-details-panel"
      requestClose={requestClose}
      onClose={onClose}
      backdropInteractive={backdropInteractive}
      head={(close) => (
        <PersonPanelHead
          {...(firstName === ''
            ? // `display_name` is the whole name already.
              { first: party.display_name, preferred: undefined, last: undefined }
            : { first: firstName, preferred: person?.preferred_name, last: person?.last_name })}
          gender={gender}
          facts={facts}
          genderIdentity={person?.gender_identity ?? ''}
          onClose={close}
        />
      )}
      strip={
        <PanelFactStrip testId="guest-strip">
          {homeCity !== '' && <PanelFact icon={MapPin}>{homeCity}</PanelFact>}
          {unitName === '' ? (
            <PanelFact icon={Home} amber>
              No cabin yet
            </PanelFact>
          ) : (
            <PanelFact icon={Home}>
              {areaName === '' ? unitName : `${unitName} · ${areaName}`}
            </PanelFact>
          )}
          {isReturning ? (
            <>
              <PanelFact icon={Repeat}>Returning</PanelFact>
              <PanelFact icon={TreePine} hidden={weekends === 0}>
                {journeyCountLabel({ ...EMPTY_JOURNEY_COUNTS, adultWeekends: weekends || 2 })}
              </PanelFact>
            </>
          ) : (
            <PanelFact icon={Star} amber>
              First-time
            </PanelFact>
          )}
        </PanelFactStrip>
      }
      foot={(close) => (
        <PersonPanelFooter
          recordUrl={`/camper/${String(personCmId)}?year=${String(year)}`}
          personCmId={personCmId}
          year={year}
          retiredAt={person?.retired_at}
          onClose={close}
        />
      )}
    >
      {notesSlot}
      <CamperAlertSection
        alerts={cabinFitAlerts(party, unit)}
        onRequestAlertClick={() => undefined}
      />
      {mates !== null && <CabinMatesSection mates={mates} onOpenParty={onOpenParty} />}
      <PartyRequestSections party={party} year={year} householdCmId={0} sessionType={sessionType} />
      <CampJourneySection
        rows={journeyRows}
        isLoading={journey.isLoading}
        error={journey.error}
        refreshFailed={journey.refreshFailed}
        onRetry={journey.retry}
        note={journeyRows.length > 0 ? journeyRows.length : undefined}
        open={journeyOpen}
        onToggle={() => {
          setJourneyOpen((open) => !open)
        }}
      />
    </SlideOverPanel>
  )
}
