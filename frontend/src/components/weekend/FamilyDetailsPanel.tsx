/**
 * Family Camp's side panel: everything the family card leaves out (spec §3.9), one click away rather
 * than on every card at once.
 *
 * It wears the frame summer campers and adult weekend guests have (kindred#2756, owner's ruling of
 * 2026-12-23), so staff learn one panel: `SlideOverPanel`, the forest head, a strip of quick facts,
 * folding sections, the shared journey section, and a foot.
 *
 * One component for the board, the map, the roster and the cabin-weekend dialog. An adult weekend's
 * guest gets `GuestDetailsPanel` instead, picked here.
 */
import { Baby, Cake, Clock, FileText, Home, Repeat, Star, TreePine, Users } from 'lucide-react'
import type { ReactNode } from 'react'

import { useCamperJourneyWithCurrentYear } from '../../hooks/camper/useCamperJourneyWithCurrentYear'
import { ChipTip } from '../../kit/Chip'
import { PanelFact, PanelFactStrip, PanelFoot, PanelHeadSubject } from '../../kit/PanelHead'
import { SlideOverPanel } from '../../kit/SlideOverPanel'
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { displayCampMinderAge } from '../../utils/age'
import { getInitial } from '../../utils/avatarUtils'
import { formatGradeName } from '../../utils/gradeUtils'
import { journeyCountLabel } from '../../utils/journeyCountLabel'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import { PersonPanelFooter } from '../camper/PersonPanelParts'
import { CamperAlertSection } from '../CamperAlertSection'
import { AdultJourneySection, AdultJourneySections } from './AdultJourneySections'
import { adultRegLabel, isSharedAdultRegCard } from './adultReg'
import { GuestDetailsPanel } from './GuestDetailsPanel'
import { HouseholdHistorySection } from './HouseholdHistorySection'
import { namedAdults, partyFamilyLabel, partyHeadcount } from './householdIdentity'
import { PanelFold } from './PanelFold'
import { partyKey } from './partyKey'
import { PartyRequestSections } from './PartyRequestSections'
import { cabinFitAlerts } from './rosterAttention'
import { OCCASION_TONE, specialOccasion } from './specialOccasion'

export interface FamilyDetailsPanelProps {
  party: RosterPartyRow
  /** The cabin it sits in, when one resolves. Undefined for a merge. */
  unit?: LodgingUnitRow | undefined
  year: number
  /** Parent-driven animated close, as the summer board does. */
  requestClose?: boolean
  onClose: () => void
  /**
   * kindred#2650 follow-up. The click-outside layer (`panel-backdrop`,
   * in `SlideOverFrame`) is `pointer-events-none` by default, DELIBERATELY: it lets a
   * click pass through to a board card/row underneath and switch families
   * directly, the contract `CamperDetailsPanel`'s identical backdrop also
   * has, exercised by every OTHER `FamilyDetailsPanel` caller
   * (`LodgingBoard`, `LodgingMap`, `HouseholdRosterTable`).
   *
   * `WeekendRosterPage`'s `familyPanelParty` site is different: it can open
   * this panel FROM WITHIN an already-open `ui/Modal`
   * (`CabinWeekendModal`), rendered — per its own divergence comment — in a
   * portal OUTSIDE `#root`'s `inert` subtree specifically so this panel
   * stays genuinely interactive there. A `pointer-events-none` backdrop in
   * THAT configuration is a hole, not a feature: nothing is meant to be
   * reached "through" it (there is no board underneath, only the modal that
   * spawned this panel), so a real click physically falls through to the
   * MODAL's own backdrop instead — which cannot tell "outside both" apart
   * from "on this panel's own content", because both routes land on the
   * identical DOM node once the panel is invisible to hit-testing (measured
   * against real Chromium; see `FamilyDetailsPanel.test.tsx`'s comment on
   * `handleBackdropClick` for the detail). Passing `true` here makes the
   * backdrop `pointer-events-auto`, so it correctly catches a genuine
   * outside click ITSELF instead of leaking it to whatever sits beneath.
   */
  backdropInteractive?: boolean
  /**
   * The weekend's `session_type` (kindred#2759), forwarded to
   * `PartyRequestSections`, which reads it ONLY through `isAdultSessionType`
   * — never the party's grain — to draw the adult guest's Jotform section.
   */
  sessionType?: string | undefined
  /**
   * The board-note section (board notes, 2026-09-25). Rendered FIRST of the
   * sections; staying absent until a note exists is the section's own job.
   */
  notesSlot?: ReactNode
  /** The weekend's name as its page title prints it, for the Adult Reg labels (OD-52). */
  weekendName?: string | undefined
  /**
   * An adult weekend guest's panel lists who else is in the cabin and opens any of them (kindred#2754).
   * The WHOLE roster, never a filtered list, and the caller's own way of opening a party.
   */
  parties?: RosterPartyRow[]
  units?: LodgingUnitRow[]
  onOpenParty?: ((party: RosterPartyRow) => void) | undefined
}

const ROW_BASE = 'flex flex-wrap items-baseline gap-2 text-sm'

/**
 * The right-aligned session on a person's row, once any Adult Reg adult is on the
 * card. Every row draws it alike: owner ruling 2026-12-08, an Adult Reg adult
 * is the same as anyone else, so the session name and the icon say enough and
 * the row carries no highlight.
 */
function SessionTag({ children }: { children: ReactNode }) {
  return (
    <span
      data-testid="party-session-tag"
      className="text-muted-foreground ml-auto text-xs whitespace-nowrap"
    >
      {children}
    </span>
  )
}

/** The paper-page icon after an Adult Reg adult's name, as the printed sheet draws it (OD-52). */
function AdultRegMark() {
  return (
    <FileText
      data-testid="adult-reg-mark"
      className="text-muted-foreground h-3 w-3 flex-shrink-0 self-center"
    />
  )
}

/** What the family is celebrating that weekend, in their words. */
function Occasion({ words }: { words: string }) {
  return (
    <div data-testid="family-panel-occasion" className="mt-1 flex items-start gap-2 text-sm">
      <Cake className={`mt-0.5 h-4 w-4 flex-shrink-0 ${OCCASION_TONE}`} />
      <span className="text-foreground min-w-0 break-words whitespace-pre-wrap">{words}</span>
    </div>
  )
}

/** Everyone who is coming: the adults, then the children, then the occasion. */
function FamilyMembers({ party, weekendName }: { party: RosterPartyRow; weekendName: string }) {
  const adults = namedAdults(party)
  const children = party.children ?? []
  const occasion = specialOccasion(party)
  // Any Adult Reg adult puts a session label on every row (OD-52).
  const showsSessions = adults.some((adult) => adult.adult_reg === true)
  return (
    <div className="flex flex-col gap-1">
      {adults.length > 0 && (
        <ul data-testid="family-panel-adults" className="flex flex-col gap-0.5">
          {adults.map((adult, index) => (
            <li
              key={`${String(adult.adult_number ?? index)}-${String(adult.display_name)}`}
              className={ROW_BASE}
            >
              <span className="text-foreground font-medium">
                {adult.adult_reg === true && adult.age != null && adult.age > 0
                  ? `${String(adult.display_name)} · ${displayCampMinderAge(adult.age)}`
                  : adult.display_name}
              </span>
              {adult.adult_reg === true && <AdultRegMark />}
              {(adult.relationship ?? '').length > 0 && (
                <span className="text-muted-foreground text-xs">{adult.relationship}</span>
              )}
              {showsSessions && (
                <SessionTag>
                  {adult.adult_reg === true ? adultRegLabel(weekendName) : weekendName}
                </SessionTag>
              )}
            </li>
          ))}
        </ul>
      )}
      {children.length > 0 && (
        <ul className="flex flex-col gap-0.5">
          {children.map((child, index) => (
            <li key={String(child.person_cm_id ?? index)} className={ROW_BASE}>
              <span className="text-foreground font-medium">{child.display_name}</span>
              {/* `FamilyCard`'s own pink, outside the four need hues: under two is a fact about the
                  child, not a need matched against a cabin. `self-center`, since an SVG has no text
                  baseline and would hang high in this `items-baseline` row (owner, 2026-08-27). */}
              {child.is_under_two === true && (
                <Baby
                  data-testid={`under-two-${String(child.person_cm_id ?? index)}`}
                  className="h-3.5 w-3.5 flex-shrink-0 self-center text-pink-500 dark:text-pink-400"
                />
              )}
              <span className="text-muted-foreground text-xs">
                {/* An age or grade we do not have is omitted, never zero. */}
                {[
                  child.age === null || child.age === undefined
                    ? ''
                    : `Age ${displayCampMinderAge(child.age)}`,
                  formatGradeName(child.grade_name, 'short') ?? '',
                ]
                  .filter((part) => part.length > 0)
                  .join(' · ')}
              </span>
              {showsSessions && <SessionTag>{weekendName}</SessionTag>}
            </li>
          ))}
        </ul>
      )}
      {occasion !== '' && <Occasion words={occasion} />}
    </div>
  )
}

/** A lone adult's "3 family weekends · 1 adult weekend". */
function JourneyCountFact({
  personCmId,
  year,
  isReturning,
}: {
  personCmId: number
  year: number
  isReturning: boolean
}) {
  const { counts, isLoading } = useCamperJourneyWithCurrentYear(personCmId, year)
  const words = isLoading ? '' : journeyCountLabel(counts)
  if (words !== '') return <PanelFact icon={TreePine}>{words}</PanelFact>
  // A returning adult has a count coming: words hold its place, unseen, so the strip does not grow a
  // line under the reader (as `GuestDetailsPanel`'s does).
  return isLoading && isReturning ? (
    <PanelFact icon={TreePine} hidden>
      2 family weekends
    </PanelFact>
  ) : null
}

const counted = (count: number, one: string, many: string) =>
  count === 0 ? '' : `${String(count)} ${count === 1 ? one : many}`

export function FamilyDetailsPanel({
  party,
  unit,
  year,
  requestClose = false,
  onClose,
  backdropInteractive = false,
  sessionType,
  notesSlot,
  weekendName = '',
  parties = [],
  units = [],
  onOpenParty = () => undefined,
}: FamilyDetailsPanelProps) {
  // On the weekend's TYPE as well: a lone Adult Reg adult is one person on a Family Camp board, and
  // keeps this panel.
  if (party.grain === 'person' && isAdultSessionType(sessionType)) {
    return (
      <GuestDetailsPanel
        party={party}
        parties={parties}
        unit={unit}
        units={units}
        year={year}
        sessionType={sessionType}
        requestClose={requestClose}
        onClose={onClose}
        backdropInteractive={backdropInteractive}
        notesSlot={notesSlot}
        onOpenParty={onOpenParty}
      />
    )
  }

  // A blank `family_camp_adults` slot is not an attending adult (kindred#2084 scan finding).
  const adults = namedAdults(party)
  const children = party.children ?? []
  const isHousehold = party.grain === 'household'
  // A person-grain party has no household, and the API sends 0 rather than omitting the field.
  const householdCmId = isHousehold ? (party.household_cm_id ?? 0) : 0
  const personCmId = isHousehold ? 0 : (party.person_cm_id ?? 0)
  // "The X Family" (kindred#2180, owner ruling 2026-08-09), derived on the server (kindred#3007). The
  // adults' names are in the first section. A person's is their own name.
  const identityLabel = partyFamilyLabel(party)
  const isAdultRegCard = party.adult_reg === true
  const loneAge = isHousehold ? 0 : (adults[0]?.age ?? 0)
  const facts = [
    ...(isHousehold
      ? [counted(adults.length, 'adult', 'adults'), counted(children.length, 'child', 'children')]
      : [loneAge > 0 ? displayCampMinderAge(loneAge) : '']),
    isAdultRegCard ? adultRegLabel(weekendName) : '',
  ].filter((fact) => fact !== '')

  const unitName = party.unit_name ?? ''
  const areaName = unit?.area_name ?? ''
  const isReturning = party.is_returning === true
  const loneOccasion = isHousehold ? '' : specialOccasion(party)

  return (
    <SlideOverPanel
      identity={partyKey(party)}
      testId="family-details-panel"
      requestClose={requestClose}
      onClose={onClose}
      backdropInteractive={backdropInteractive}
      head={(close) => (
        <PanelHeadSubject
          letter={getInitial(identityLabel.replace(/^The /, ''))}
          name={identityLabel}
          facts={facts}
          onClose={close}
        />
      )}
      strip={
        <PanelFactStrip testId="family-strip">
          {unitName === '' ? (
            <PanelFact icon={Home} amber>
              No cabin yet
            </PanelFact>
          ) : (
            <PanelFact icon={Home}>
              {areaName === '' ? unitName : `${unitName} · ${areaName}`}
              {party.is_merged_slot === true && (
                <ChipTip
                  content="Two rooms combined into one slot"
                  shape="full-2x0.5-xs-sb"
                  tone="white_20.noink.nodark"
                  className="ml-1.5"
                >
                  Merged
                </ChipTip>
              )}
            </PanelFact>
          )}
          {(party.arrival_eta ?? '') !== '' && (
            <PanelFact icon={Clock}>{party.arrival_eta}</PanelFact>
          )}
          {isReturning ? (
            <PanelFact icon={Repeat}>Returning</PanelFact>
          ) : (
            <PanelFact icon={Star} amber>
              First-time
            </PanelFact>
          )}
          {personCmId > 0 && (
            <JourneyCountFact personCmId={personCmId} year={year} isReturning={isReturning} />
          )}
        </PanelFactStrip>
      }
      foot={(close) =>
        personCmId > 0 ? (
          <PersonPanelFooter
            recordUrl={`/camper/${String(personCmId)}?year=${String(year)}`}
            personCmId={personCmId}
            year={year}
            retiredAt={party.guest?.retired_at}
            onClose={close}
          />
        ) : (
          <PanelFoot onClose={close} />
        )
      }
    >
      {notesSlot}
      <CamperAlertSection
        alerts={cabinFitAlerts(party, unit)}
        onRequestAlertClick={() => undefined}
      />
      {isHousehold ? (
        // `partyHeadcount`, NOT `party.party_size`: that is a BED count (kindred#1925, #2046) and can
        // disagree with the names listed here (kindred#2152).
        <PanelFold
          title={isAdultRegCard ? 'Adults' : 'Family'}
          icon={Users}
          tone="pink"
          note={partyHeadcount(party)}
        >
          <FamilyMembers party={party} weekendName={weekendName} />
        </PanelFold>
      ) : (
        loneOccasion !== '' && <Occasion words={loneOccasion} />
      )}
      <PartyRequestSections
        party={party}
        year={year}
        householdCmId={householdCmId}
        sessionType={sessionType}
      />
      {isSharedAdultRegCard(party) ? (
        // Two or more Adult Reg adults and no one else: a journey each (kindred#3648).
        <AdultJourneySections
          key={householdCmId}
          adults={adults}
          householdCmId={householdCmId > 0 ? householdCmId : null}
          year={year}
        />
      ) : (
        <HouseholdHistorySection
          householdCmId={householdCmId > 0 ? householdCmId : null}
          currentYear={year}
        />
      )}
      {personCmId > 0 && <AdultJourneySection personCmId={personCmId} year={year} />}
    </SlideOverPanel>
  )
}
