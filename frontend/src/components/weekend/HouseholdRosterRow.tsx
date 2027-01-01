/**
 * One placeable party.
 *
 * Family camp: CampMinder enrols only the CHILDREN, so the adults come from
 * the scraped `family_camp_adults` table and the party is a household.
 * Adult weekends: individuals enrol directly, so the party is one person and
 * has no children.
 *
 * Attention level (required a decision vs settled) is carried by the section
 * heading in `HouseholdRosterTable`, not by this row — a per-row left-edge
 * stripe used to repeat it here, but the stripe colour was CONSTANT within a
 * section and so restated the heading the row was already sitting under
 * (kindred#2072-rail). Deleted rather than kept for consistency's sake: a
 * constant is not a signal.
 */
import { Accessibility, Baby, Cake, Clock, ShieldAlert } from 'lucide-react'
import { TABLE_LOOK, airy } from '../../kit/tableLooks'
import { Fragment } from 'react'

import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { displayCampMinderAge } from '../../utils/age'
import { guestAge, namedAdults, partyIdentityLabel } from './householdIdentity'
import { GLYPH_BASE } from './NeedGlyph'
import { HistoryMark, NeedMarks, OneAdultMark } from './PartyMarks'
import type { AttentionLevel } from './rosterAttention'
import { ATTENTION_LABEL, partyAttention } from './rosterAttention'
import { RosterRequestCell } from './RosterRequestCell'
import { OCCASION_TONE, specialOccasion } from './specialOccasion'
import { ChipTip } from '../../kit/Chip'
import { Tooltip } from '../../kit/Tooltip'

const LOOK = airy(TABLE_LOOK.list)

export interface HouseholdRosterRowProps {
  party: RosterPartyRow
  /** Whether this weekend has a Requests column at all. */
  showRequests: boolean
  /** The assigned cabin from `resolvePartyUnit`, a merged slot's included. */
  unit?: LodgingUnitRow | undefined
  /** Whether another party is in the same room (`overlappingPartyKeys`). */
  sharesCabin?: boolean
  /** The weekend's `session_type`, read only through `isAdultSessionType`. */
  sessionType?: string | undefined
  /**
   * Opens `FamilyDetailsPanel` for this row's party (kindred#1996). The row
   * itself stays icons-only per kindred#1889 — this only routes to where the
   * narrative and request text already live, the same way `FamilyCard`
   * routes to the identical panel on Housing and Map.
   */
  onOpen: (party: RosterPartyRow) => void
}

const REASON_TONE: Record<AttentionLevel, string> = {
  required: 'text-red-700 dark:text-red-400',
  unmet: 'text-red-700 dark:text-red-400',
  unplaced: 'text-amber-700 dark:text-amber-400',
  unverified: 'text-muted-foreground',
  settled: '',
}

/**
 * "1 adult · 2 children" — the PEOPLE this row prints, broken out.
 *
 * NOT `party.party_size`: that is a BED count since #1925/#2046 (blank and
 * placeholder adult slots dropped, a child under 18 months discounted), so for
 * an infant household it sits below the members listed just underneath. This
 * line and that list have to agree, which is what kindred#2152 is about.
 *
 * NOT `partyHeadcount` either, and this is the interesting half: it wants the
 * same PEOPLE number, but as two figures rather than one. `partyHeadcount`
 * returns only their sum, so substituting it would render "3" where the row
 * needs "1 adult · 2 children". The genuinely shared primitive is
 * `namedAdults`, which this already calls — there is no duplicated arithmetic
 * left here to hoist. `HouseholdRosterTable.test` pins both halves.
 */
function composition(party: RosterPartyRow): string {
  // A blank `family_camp_adults` slot is not an attending adult -- counting
  // it inflated this figure right beside the (now-filtered) identity label
  // above it (kindred#2084 scan finding).
  const adults = namedAdults(party).length
  const children = party.children?.length ?? 0
  const parts: string[] = [`${String(adults)} adult${adults === 1 ? '' : 's'}`]
  if (children > 0) {
    parts.push(`${String(children)} child${children === 1 ? '' : 'ren'}`)
  }
  return parts.join(' · ')
}

/**
 * Accommodation, which no cabin field answers, so it is never graded and never
 * takes the unmet red FILL. Required and requested are different asks: the
 * icon and the hover words both say which.
 */
function AccommodationMark({ party }: { party: RosterPartyRow }) {
  if (party.flags?.needs_accommodation !== true) return null
  const required = party.flags.accommodation_is_mandatory === true
  const Icon = required ? ShieldAlert : Accessibility
  const label = required ? 'Accommodation required' : 'Accommodation requested'
  return (
    <Tooltip
      content={label}
      aria-label={label}
      className={`${GLYPH_BASE} border-border bg-transparent`}
    >
      <Icon
        className={`h-3 w-3 ${required ? 'text-red-500 dark:text-red-400' : 'text-muted-foreground'}`}
      />
    </Tooltip>
  )
}

/**
 * The Adult-Infant form answer. The board draws no mark for it, but an adult
 * weekend's roster filters by it, so the row has to show why it matched. Muted
 * where the computed Child under 2 mark is pink.
 */
function InfantMark({ party }: { party: RosterPartyRow }) {
  if (party.flags?.has_infant !== true) return null
  return (
    <Tooltip
      content="Infant in party"
      aria-label="Infant in party"
      className={`${GLYPH_BASE} border-border bg-transparent`}
    >
      <Baby className="text-muted-foreground h-3.5 w-3.5" />
    </Tooltip>
  )
}

/** Family Camp's special occasion answer (kindred#2532), in words on hover. */
function OccasionMark({ party }: { party: RosterPartyRow }) {
  const occasion = specialOccasion(party)
  if (occasion === '') return null
  const label = `Special occasion: ${occasion}`
  return (
    <Tooltip
      content={label}
      aria-label={label}
      data-testid="roster-occasion"
      className={`flex-shrink-0 ${OCCASION_TONE}`}
    >
      <Cake className="h-4 w-4" />
    </Tooltip>
  )
}

export function HouseholdRosterRow({
  party,
  showRequests,
  unit,
  sharesCabin = false,
  sessionType,
  onOpen,
}: HouseholdRosterRowProps) {
  const isAssigned = (party.unit_name ?? '').length > 0
  const attention = partyAttention(party, unit)
  // A blank `family_camp_adults` slot is not an attending adult -- rendering
  // it left a dangling ', ' separator with nothing after it (kindred#2084
  // scan finding).
  const adults = namedAdults(party)
  const children = party.children ?? []
  const showAdults = party.grain === 'household'
  const age = guestAge(party)
  const lastYearCabin = (party.last_year_cabin ?? '').trim()

  return (
    // `role="button"` used to live here, overriding the native `row` role —
    // `queryAllByRole('row')` collapsed to 1 (the header alone) and the four
    // `<td>` cells lost their owning row (kindred#2063). The affordance
    // lives in the first cell instead, which keeps row/cell semantics intact
    // and still satisfies `clickoutsidePredicate`'s `isInteractive` check
    // (`button` is already in its selector list).
    <tr>
      <td className={`${LOOK.tdBare} relative has-[>div>button:focus-visible]:z-[1]`}>
        {/* THE EXPLICIT OPEN CONTROL (kindred#2222). The cell used to be one
            `<button>` wrapping every line, including the Returning/
            First-time badges — a `<button>`'s content model forbids an
            interactive descendant, so the open action moved to a separate
            control rather than staying the wrapping element.
            The badges are laid out here as siblings of the control rather
            than a shrunken click target, using the "stretched link" trick:
            `hover:bg-muted/30` lives on THIS wrapper (so the
            hover wash paints behind the text, not over it — CSS `:hover`
            reaches every ancestor of whatever the pointer is actually over),
            and `relative` on the CELL, not here: a tall row's cell goes on
            below these words, and a click there opens the family too. This
            wrapper draws the control's focus ring as well, so the ring stays
            round the words, and the focused cell stands over the next row's,
            which would paint over the ring's bottom edge. The control itself
            is an `absolute inset-0` button carrying the click/keyboard
            activation, and the visible content below is a plain,
            non-positioned sibling — which a
            positioned `absolute` box always paints ABOVE regardless of DOM
            order. The interactive things in the content are the Returning/
            First-time mark and the occasion's cake: a `kit/Tooltip` trigger is
            `relative` and comes later in the DOM, so it sits above this layer
            and gets its own hover. */}
        <div className="hover:bg-muted/30 has-[>button:focus-visible]:ring-ring transition-colors has-[>button:focus-visible]:rounded has-[>button:focus-visible]:ring-2">
          <button
            type="button"
            aria-label={partyIdentityLabel(party)}
            onClick={() => {
              onOpen(party)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onOpen(party)
              }
            }}
            className="absolute inset-0 cursor-pointer focus-visible:outline-none"
          />
          {/* Content below stays `<span>`, never `<div>`/`<p>` — a `<button>`'s
              content model is phrasing content only, the same reason
              `FamilyCardIdentity` (this row's card-view counterpart) is spans
              throughout. Tailwind's `block`/`flex` classes still give each span
              the same layout its `<div>`/`<p>` had. Kept even though this is no
              longer literally inside the button: the grammar is shared with the
              card on purpose. */}
          <div className="py-2 pr-2 pl-3 text-left">
            {/* No wrap: a long name wraps inside itself and the mark stays beside it. */}
            <span className="flex items-center gap-x-2">
              {/* kindred#2084: this used to be `party.display_name` -- CampMinder's
                  mailing_title salutation, which disagreed with the real
                  attending-adult list on about a quarter of 2026's rostered households.
                  Reuses FamilyCard's own construction (`householdIdentity.ts`)
                  instead, so staff never learn two identities for one household.
                  Also the control's `aria-label` above, now that this text is a
                  sibling of the control rather than its accessible-name source. */}
              <span
                data-testid="household-row-name"
                className="text-foreground text-sm font-semibold"
              >
                {partyIdentityLabel(party)}
              </span>
              {age !== null && (
                <span
                  data-testid="household-row-age"
                  className="text-muted-foreground -ml-1 flex-shrink-0 text-xs"
                >
                  · {displayCampMinderAge(age)}
                </span>
              )}
              {/* Both grains since kindred#2767 (owner ruling 2026-09-23, one
                  returning rule). */}
              <HistoryMark party={party} size="row" />
              <OccasionMark party={party} />
            </span>
            {/* Only the two states that name a real failure get words. "No cabin
                yet" would repeat the Cabin column's "Unassigned", and an
                unverified need would repeat the chips under Housing needs — the
                rail and the section heading already carry the state. */}
            {(attention.level === 'required' || attention.level === 'unmet') && (
              <span className={`mt-0.5 block text-xs font-medium ${REASON_TONE[attention.level]}`}>
                {/* `ATTENTION_LABEL`, not a hardcoded copy of it. The two had
                    already diverged once by the time kindred#2072 renamed the
                    card's chip: this line spelled the label out, so the rename
                    would have left the roster saying one thing and the card
                    beside it another. The label is explicitly NOT LOCKED —
                    it is parked for staff input — so it has to be one edit. */}
                {attention.level === 'required' ? ATTENTION_LABEL.required : attention.reason}
              </span>
            )}
            {/* A guest is one adult by definition, so the count says nothing. */}
            {(showAdults || children.length > 0) && (
              <span className="text-muted-foreground mt-1 block text-xs tabular-nums">
                <OneAdultMark party={party} size="row" />
                {composition(party)}
              </span>
            )}
            {/* Members are reference detail, not scanning material — one wrapped
                line rather than two stacked ones, so a full roster stays a page. An
                adult weekend enrols the individual directly, so the party IS the
                adult and `display_name` above already named them. */}
            <span
              data-testid="household-row-members"
              className="text-muted-foreground/75 mt-0.5 block text-xs leading-snug"
            >
              {showAdults &&
                adults.map((adult, index) => (
                  <Fragment
                    key={`${String(adult.adult_number ?? index)}-${String(adult.display_name)}`}
                  >
                    {index > 0 && ', '}
                    {/* Each name is its own element so it stays one text node —
                        a separator inside the span would split it. */}
                    <span>{adult.display_name}</span>
                  </Fragment>
                ))}
              {children.map((child, index) => (
                <Fragment key={String(child.person_cm_id ?? index)}>
                  {(index > 0 || (showAdults && adults.length > 0)) && ' · '}
                  <span>
                    {child.age === null || child.age === undefined
                      ? child.display_name
                      : `${String(child.display_name)} (${displayCampMinderAge(child.age)})`}
                  </span>
                </Fragment>
              ))}
            </span>
          </div>
        </div>
      </td>

      <td className={LOOK.tdWrap}>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`text-sm ${isAssigned ? 'text-foreground font-medium' : 'text-muted-foreground italic'}`}
          >
            {isAssigned ? party.unit_name : 'Unassigned'}
          </span>
          {party.is_merged_slot === true && (
            // Outside the row button, so this one CAN be a real trigger
            // (kindred#2177).
            <ChipTip content="Two rooms combined into one slot" shape="pill" tone="stone">
              Merged
            </ChipTip>
          )}
        </div>
        {(party.arrival_eta ?? '').length > 0 && (
          <p className="text-muted-foreground mt-1 inline-flex items-center gap-1 text-xs">
            <Clock className="h-3 w-3" />
            {party.arrival_eta}
          </p>
        )}
        {/* The board's own field and caveat: a YEAR'S housing, not a weekend's
            (`FamilyCard`, kindred#2336). */}
        {lastYearCabin !== '' && (
          <p className="text-muted-foreground mt-1 text-xs">Last year: {lastYearCabin}</p>
        )}
      </td>

      {showRequests && (
        <td className={LOOK.tdWrap}>
          <RosterRequestCell party={party} sessionType={sessionType} sharesCabin={sharesCabin} />
        </td>
      )}

      <td className={LOOK.tdWrap}>
        {/* The board's need icons, graded against this cabin by the board's own
            calculation. Drawing them reads no medical text; opening one reads
            that one household's, for `bunking.manage`, as on the board. The
            whole narrative is `FamilyDetailsPanel`'s (kindred#1889). */}
        <div className="flex flex-wrap items-center gap-1">
          <AccommodationMark party={party} />
          <NeedMarks party={party} unit={unit} />
          <InfantMark party={party} />
        </div>
      </td>
    </tr>
  )
}
