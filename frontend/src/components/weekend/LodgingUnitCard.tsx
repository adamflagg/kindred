/**
 * One slot on the board: a room, whoever is in it, and whether that is a
 * problem.
 *
 * A slot, not a column. A summer bunk column is tall because it holds 10–14
 * campers; a lodging unit holds nothing, one party, or — rarely — two
 * parties who agreed to share. A property's worth of rooms cannot each be a
 * column, so these are small cards in a wrapping grid.
 *
 * The card asserts nothing it cannot support. `sleeps: null` means UNKNOWN and
 * renders as an em dash: the API already maps PocketBase's stored 0 to null,
 * and "sleeps 0" would be a lie about a cabin nobody has measured.
 */
import { Chip } from '../../kit/Chip'
import {
  useDraggable,
  useDroppable,
  type DraggableAttributes,
  type DraggableSyntheticListeners,
} from '@dnd-kit/core'
import {
  Accessibility,
  ArrowLeftRight,
  Bath,
  BedDouble,
  CloudOff,
  Thermometer,
  Merge,
  Plug,
  Plus,
  Refrigerator,
  Snowflake,
  Split,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'

import { bedWords } from '../../types/beds'
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import type { CardNoteSlots } from '../../types/noteSlots'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import { Tooltip } from '../../kit/Tooltip'
import { guestsAndBeds, occupancyClaim } from './adultCapacity'
import { capAmenityMarks, type AmenityMark, type AmenityMarkKey } from './amenityCap'
import { startAmenityCapCueBreath, type AmenityCapCueBreath } from './amenityCapCue'
import {
  occupiedCodes,
  overlappingPartyKeys,
  partySize,
  roomNamerFor,
  slotOccupancy,
  type BoardSlot,
} from './boardLayout'
import { AssignFamilyModal, type JotformFilingChoice } from './AssignFamilyModal'
import { isValidMergeTarget, mergeDragId, unitDroppableId } from './dragPlacement'
import { FamilyCard } from './FamilyCard'
import { partyHeadcount } from './householdIdentity'
import {
  NEUTRAL,
  hasNoRoom,
  resolveDragFit,
  unitDragCapacity,
  type DragCapacity,
  type DragFit,
} from './needsFit'
import { resolveRingPrecedence } from './ringPrecedence'
import { effectiveBeds, effectiveSleeps } from './rosterAttention'
import { partyKey } from './partyKey'
import { hasSomebodyToSwap } from './spaceSwap'
import {
  coveringWriteIns,
  writeInDemand,
  writeInEntries,
  type UnitAvailabilityWrite,
  type WriteInEntry,
  type WriteInRemoval,
} from './writeIn'
import { WriteInCard } from './WriteInCard'
import { KIT_ROW_BTN } from '../../kit/tokens'

/**
 * The card's border/ring treatment, keyed off an ordered, MUTUALLY EXCLUSIVE
 * `ringState` — these two (plus `plain`) fight over the same CSS slot
 * (`border-color` plus a Tailwind `ring-*` box-shadow), so only one may ever
 * paint at a time. That used to matter concretely: `.border-amber-400`
 * (consent) and `.border-primary` (an active drop target) could both be true
 * at once, and which one painted depended on which utility Tailwind's
 * generated stylesheet happened to emit LATER — a byte offset, not an intent.
 *
 * ⚠️ THERE WAS A THIRD STATE AND IT IS STRUCK (kindred#2179, owner ruling
 * 2026-08-09). `shared` drew a ring in the area hue on any card holding two
 * families, as an inline `boxShadow` because `hue` is a runtime value. It
 * fired on the units DESIGNED to hold several families, so it was on almost
 * all the time — and a constant is not a signal. NOTHING REPLACED IT: not a
 * subtler ring, not a fixed hue, not a smaller dot. `consentFlagged` already
 * outranked it, so every share worth an alarm was already caught. The one
 * occupancy warning that was genuinely rare — a second party in a unit
 * classified `single_party` — was a chip on a channel of its own, and
 * kindred#2072 struck that too: it never fired, because all the room-sharing
 * cards in the registry are classified `shareable`.
 *
 * With that ring gone, nothing here writes `box-shadow` inline any more, so
 * `.card-lodge`'s own elevation AND its `:hover` lift (`index.css`) apply to
 * every card again — neither of which the composed inline value could hand
 * back, since inline always beats a stylesheet rule for the same property.
 *
 * Dimming (an invalid merge target mid-drag) and dashing (an empty room) are
 * DELIBERATELY NOT in this table — they are additive booleans where this
 * table is consulted, because `opacity`/`pointer-events` (dimming) and
 * `border-style` (dashing's dashed edge) don't compete with `border-color`
 * or `box-shadow`. Folding all five into one exclusive `cardState` string, as
 * an earlier version of this file did, silently dropped real combinations
 * that used to co-render: a consent-flagged room mid an invalid merge drag
 * lost its amber accent entirely, and an empty room lost its dashed border
 * mid an invalid drag.
 *
 * One piece of dashing is NOT additive, and stays gated below rather than
 * joining `border-dashed` in the unconditional list: the open-space forest
 * tint (#2093, `bg-primary/10`) targets the SAME `background-color` property
 * as `dropTarget`'s own `bg-primary/5` — reintroducing, for exactly this one
 * pairing, the identical byte-offset race this table exists to kill. An empty
 * room being actively hovered for a drop keeps its dashed OUTLINE but not the
 * tint, so `dropTarget`'s own background wins outright.
 *
 * Module scope, not component state: this table references nothing per-card
 * and would otherwise be rebuilt on every card on a board.
 */
const RING_CLASSES: Record<'dropTarget' | 'consentFlagged' | 'plain', string> = {
  dropTarget: 'border-primary ring-primary/50 bg-primary/5 ring-2',
  // `ring-2` rather than the original `ring-1`: promoted when the struck
  // shared mark needed a weight to lose to, and KEPT after it went — a 1px
  // edge was too quiet for the one alarm this card raises at rest.
  consentFlagged: 'border-amber-400 ring-2 ring-amber-400/40 dark:border-amber-500',
  plain: '',
}

/**
 * The needs-misfit mark (#1912) — TEXTURE, and nothing else.
 *
 * The board's hues are committed (forest to area identity, amber to share
 * consent, red to over-capacity), so a fifth meaning cannot have a fifth
 * colour without collapsing the ones that exist. It cannot have an OPACITY
 * either: the 2026-08-09 signal-vocabulary ruling assigns one channel per
 * question, and `opacity-40` is REFUSAL ("you may not") — spoken for by the
 * invalid merge target below, and by that alone since kindred#2432 struck the
 * written-into space's refusal. This mark says "it will work; nothing
 * here meets the need", which is a different KIND of statement rather than a
 * weaker refusal, so it stays at full contrast: legible, droppable, flagged.
 *
 * Still the only occupant of `background-image`, and still never a
 * `RING_CLASSES` entry — that table exists for channels that fight over one
 * CSS property, and nothing contends for this one.
 *
 * ⚠️ IT NO LONGER COMPOSES WITH THE FOREST TINT, and this comment used to say
 * it did. The two sit on orthogonal properties, so they CAN co-render; the
 * owner ruled on 2026-08-21 that they must not. A conflict draws the hatch
 * and loses the wash — gaining the hazard and losing the invitation are two
 * halves of one mark. Drawn at board scale the old composite read as a dull
 * deactivated grey rather than a warning, which is the visual language #2093
 * had just moved the open marker away from. The exclusion is enforced by
 * `dragFit.state` being ONE enum, not by these two rules racing.
 *
 * Degree is the hatch PERIOD and only the period — same angle, same ink, same
 * alpha, tighter lines. Grading NONE from SOME on a second channel is exactly
 * the collapse the ruling struck.
 *
 * An ARBITRARY PROPERTY rather than a `bg-` utility, so there is no question
 * of Tailwind inferring `background-color` from a gradient value; and a
 * `--foreground` token rather than a fixed ink, so the mark inverts with the
 * theme for free. Both class strings are complete literals because Tailwind
 * scans raw source text — a composed string emits nothing at all, which is
 * the `forest-950` failure (#1894) CLAUDE.md §4 names. Verified against a
 * real `vite build`: both rules are in the emitted stylesheet, setting
 * `background-image` and no other property.
 */
const NEEDS_HATCH_CLASSES: Record<'unmet' | 'partial', string> = {
  unmet:
    '[background-image:repeating-linear-gradient(45deg,transparent_0_4px,hsl(var(--foreground)_/_0.06)_4px_7px)]',
  partial:
    '[background-image:repeating-linear-gradient(45deg,transparent_0_12px,hsl(var(--foreground)_/_0.06)_12px_15px)]',
}

/**
 * The amenity row's icon + label per mark, keyed by `amenityCap.ts`'s own
 * `AmenityMarkKey` — kindred#2327 follow-up. The `data-testid` each mark
 * used to carry inline (`amenity-bathroom`, `amenity-ac`, …) is derived from
 * the key rather than restated, so a key can never drift from its testid.
 *
 * Module scope, not component state, matching `RING_CLASSES` and
 * `NEEDS_HATCH_CLASSES` above: nothing here references a per-card value.
 */
const AMENITY_MARK_META: Record<AmenityMarkKey, { Icon: LucideIcon; ariaLabel: string }> = {
  bathroom: { Icon: Bath, ariaLabel: 'Bathroom in unit' },
  power: { Icon: Plug, ariaLabel: 'Power' },
  ac: { Icon: Snowflake, ariaLabel: 'Air conditioning' },
  fridge: { Icon: Refrigerator, ariaLabel: 'Fridge' },
  heat: { Icon: Thermometer, ariaLabel: 'Heat' },
  'not-weatherized': { Icon: CloudOff, ariaLabel: 'Not weatherized' },
  'step-free': { Icon: Accessibility, ariaLabel: 'Step-free' },
}

/**
 * The footer when a card has all four of its buttons (Assign, Swap, Merge, Split). At the board's narrowest column they
 * have 252px, and at their own size they need 265 before any gap, so Split took a second line.
 */
const FOUR_BUTTONS = 'gap-1 *:gap-0.5! *:px-[5px]!'

/**
 * The order the row has always drawn these seven in — unchanged by the cap.
 * `amenityCap.ts`'s `AMENITY_PRIORITY` decides WHICH 3 survive; this decides
 * where in the row they sit once they do (`capAmenityMarks` returns its
 * `visible` set in the order it was GIVEN, never priority order, precisely
 * so this ordering carries through unchanged).
 */
const AMENITY_RENDER_ORDER: readonly AmenityMarkKey[] = [
  'bathroom',
  'power',
  'ac',
  'fridge',
  'heat',
  'not-weatherized',
  'step-free',
]

/**
 * The icon-only hover/focus popover — the owner's "all of them in an icon
 * only pop" (mockup correction-box, 2026-08-31), reusing `ui/Tooltip` rather
 * than building a second popover primitive. ALL of the unit's marks, never
 * only the dropped ones: a staff member checking one hidden mark should see
 * the whole picture, not have to also read the row for the other two.
 */
function AmenityCapPopover({ marks }: { marks: ReadonlyArray<AmenityMark<AmenityMarkKey>> }) {
  return (
    <div className="flex items-center gap-1.5" data-testid="amenity-cap-popover">
      {marks.map((mark) => {
        const { Icon, ariaLabel } = AMENITY_MARK_META[mark.key]
        return (
          <Icon
            key={mark.key}
            aria-label={ariaLabel}
            data-testid={`amenity-${mark.key}-popover`}
            className="h-3.5 w-3.5"
          />
        )
      })}
    </div>
  )
}

export interface LodgingUnitCardProps {
  slot: BoardSlot
  /**
   * The whole registry the board was built from — needed ONLY to expand a
   * container code to the rooms beneath it when deciding which parties overlap
   * (`overlappingPartyKeys`). A card cannot answer that from its own slot: the
   * party naming the building and the party naming one of its rooms both land
   * here, and the codes alone do not intersect.
   *
   * Defaults to `[]`, which degrades to raw-code comparison — correct whenever
   * no container is named, which is every leaf card.
   */
  units?: LodgingUnitRow[]
  /** Placement is live: a scenario is selected and the user holds `bunking.manage`. */
  canPlace?: boolean
  /**
   * Availability is writable: the user holds `bunking.manage` and a weekend is
   * selected.
   *
   * SEPARATE from `canPlace`, which also requires a scenario. This write
   * CARRIES one and never requires one (kindred#2382 PR 4) — blank is the LIVE
   * board, a scope in its own right — so gating it on one would make a
   * write-in unrecordable unless a draft plan happened to be open.
   */
  canSetAvailability?: boolean
  /** True while THIS unit's availability write is in flight. */
  savingAvailability?: boolean
  /**
   * NO UNIT PARAMETER. The write NAMES the unit it targets (`unitId` on
   * `UnitAvailabilityWrite`), which for an inherited write-in is this card's
   * building or one of its rooms rather than the card itself. Passing the card
   * alongside it would offer the caller the wrong one of the two, which is the
   * bug this shape removes rather than documents.
   */
  onSetAvailability?: (write: UnitAvailabilityWrite) => void
  /**
   * Remove ONE occupant, leaving whoever else is in the cabin — kindred#2583
   * step 4, sending step 7's `DELETE /api/lodging/write-ins`.
   *
   * A SECOND CHANNEL rather than a shape on `onSetAvailability`, because it is
   * a different verb on a different endpoint. `familyAvailable: null` still
   * means CLEAR THIS UNIT ENTIRELY and still has a caller here — the × on a
   * row whose occupant nobody named, which has no row-addressed delete.
   *
   * NO UNIT PARAMETER, for the reason `onSetAvailability` above gives: the
   * removal NAMES the unit that holds the row, which for an inherited write-in
   * is not this card.
   */
  onRemoveWriteIn?: (removal: WriteInRemoval) => void
  /**
   * Merge/split is writable: the user holds `bunking.manage` and a weekend is
   * selected.
   *
   * SEPARATE from `canPlace`, which also requires a scenario. A draw level is
   * never CampMinder-sourced — no sync writes it — so, unlike a placement,
   * there is no mirror truth for a merge to overwrite. This is the same two
   * conditions as `canSetAvailability`, for the analogous reason, not a third
   * gate of its own.
   */
  canMerge?: boolean
  /**
   * The card currently being dragged BY ITS MERGE HANDLE, or `null`/`undefined`
   * when no card drag is in flight. Every card receives the same value and
   * decides its own validity from it — the gender-rule analogue for this
   * gesture (`isValidDropTarget` on summer's `BunkCard`).
   */
  mergeSourceUnit?: LodgingUnitRow | null
  /**
   * The FAMILY currently in flight, or `null`/`undefined` when no party drag
   * is running — the same board-wide broadcast `mergeSourceUnit` above is,
   * and for the same reason: every card gets the identical value and decides
   * its own verdict from it.
   *
   * The card has no other way to know. Fit is a question about a PAIR, and
   * until #1912 this component only ever saw one half of it.
   *
   * A merge drag never sets this — `LodgingBoard` clears `dragging` the
   * moment it recognises a card drag — so the misfit hatch and the invalid
   * merge dim cannot be raised by the same gesture, and no gate between them
   * is needed here.
   */
  draggingParty?: RosterPartyRow | null
  /**
   * Split a combined card back into its rooms. Rendered only on one, and
   * only when `canMerge` — `undefined` is how the board spells "not writable
   * right now" under `exactOptionalPropertyTypes`, matching `onSetAvailability`
   * above.
   */
  onSplit?: (unit: LodgingUnitRow) => void
  /**
   * Merge this room into its parent — the ACTIVATION path for the same write
   * the drag gesture makes.
   *
   * The board registers only Mouse and Touch sensors, so the handle is a
   * focusable button announcing itself as draggable that a keyboard cannot
   * work, while its inverse (`Split`) is an ordinary button that a keyboard
   * can. This closes that asymmetry without touching the sensor set, which
   * would change party placement too.
   *
   * No drop target is needed to make the intent unambiguous: merging is
   * PROMOTION TO THE PARENT, and dropping on either sibling resolves to that
   * same parent (`resolveMergeDrop` returns `source.parent_code` whichever
   * sibling was hit), so this asks for the identical write.
   */
  onMerge?: (unit: LodgingUnitRow) => void
  /** Start a swap from this space. Handed over only where families can be placed. */
  onSwap?: ((unit: LodgingUnitRow) => void) | undefined
  /** True while THIS unit's merge/split write is in flight. */
  savingMerge?: boolean
  /**
   * Every UNPLACED party on the weekend — the picker's list (kindred#2080).
   *
   * NEVER pre-filtered by fit, on the owner's ruling: a minority of units answer
   * the bathroom need and many registrations ask for one, so a
   * list narrowed to "what fits" would be empty most of the time.
   * `placementCandidates` annotates and orders them instead, and carries the
   * arithmetic — including why the supply looked far smaller until 2026-08-20.
   */
  unplacedParties?: RosterPartyRow[]
  /**
   * Place a family in THIS space — the activation path for the write the drag
   * gesture makes, for a staff member who has the space on screen and not the
   * family.
   *
   * `undefined` is how the board spells "not writable right now" under
   * `exactOptionalPropertyTypes`, matching `onSetAvailability` and `onSplit`
   * above. The board resolves the intent through `resolvePickerPlacement`,
   * which is `resolveDrop` — there is one placement path, not two.
   *
   * Returns NOTHING, deliberately. It used to hand back whether the write
   * actually landed (kindred#2219 round 6, CodeRabbit finding) so the card
   * could hold back an `sr-only` announcement on a refused intent or a
   * rolled-back mutation. kindred#2348 deleted that announcement, and with
   * it the only reader the boolean ever had — a return value nobody reads is
   * a contract that drifts, so it goes with the feature rather than sitting
   * here inviting a future caller to trust it. Both failure paths are still
   * handled where they always were, inside `LodgingBoard.placeParty`.
   */
  onPlaceParty?: (unit: LodgingUnitRow, party: RosterPartyRow) => void
  onOpenParty: (party: RosterPartyRow) => void
  /**
   * The weekend's `session_type`, threaded from `WeekendRosterPage` through
   * `LodgingBoard` (kindred#2765) — the same name and shape
   * `HouseholdRosterTable` takes. Read ONLY through `isAdultSessionType`.
   *
   * On an adult weekend a shared cabin is judged against
   * `ADULT_SHARED_CABIN_GUESTS` rather than its beds, every other unit makes no
   * capacity claim, and an unsized write-in is one guest — `adultCapacity.ts`.
   * `''` (the default) is a family weekend, unchanged.
   */
  sessionType?: string
  /** The session is male-only (Men's): the Assign dialog's chips drop "Child under 2". */
  maleOnly?: boolean
  /**
   * kindred#2759 follow-up, ADULT WEEKENDS ONLY. The weekend's unlinked
   * Jotform filings, offered by the write-in box so a write-in can be made
   * FROM one; and the click a Jotform-linked write-in answers with its panel.
   * Both are ignored on any other weekend, whatever the payload carries.
   */
  jotformFilings?: readonly JotformFilingChoice[] | undefined
  onOpenWriteIn?: ((entry: WriteInEntry) => void) | undefined
  /**
   * Board-note slots per party (board notes). Must be a STABLE function
   * returning cached objects (`useNoteSlots`), or this memo'd card and every
   * FamilyCard in it re-render.
   */
  partyNoteSlots?: ((party: RosterPartyRow) => CardNoteSlots | undefined) | undefined
}

/**
 * What the shell hands the memo'd body: the dnd-kit hook results, plus the
 * two merge-gate facts derived from them. dnd-kit's OWN types, not
 * `Record<string, unknown>` — erased, `mergeAttributes` and `mergeListeners`
 * become the same structural type and swapping them at the call site would
 * type-check, which is exactly the mistake the handle's comment warns about.
 */
interface DndBridge {
  mergeAttributes: DraggableAttributes
  mergeListeners: DraggableSyntheticListeners
  setMergeDragRef: (n: HTMLElement | null) => void
  isMergeOver: boolean
  isUnitOver: boolean
  setCardRef: (n: HTMLDivElement | null) => void
  /**
   * Derived in the SHELL, which already needs both to gate the droppables,
   * and ridden down here rather than re-derived from `mergeSourceUnit` —
   * two derivations 1,000 lines apart is how a card ends up dimmed and
   * unclickable while still an enabled drop target, or the reverse.
   */
  mergeDragActive: boolean
  isValidTarget: boolean
}

const LodgingUnitCardInner = memo(function LodgingUnitCardInner({
  mergeAttributes,
  mergeListeners,
  mergeDragActive,
  isValidTarget,
  setMergeDragRef,
  isMergeOver,
  isUnitOver,
  setCardRef,
  slot,
  units = [],
  canPlace = false,
  canSetAvailability = false,
  savingAvailability = false,
  onSetAvailability,
  onRemoveWriteIn,
  canMerge = false,
  // NOT destructured here: `mergeSourceUnit` is the SHELL's input — the body
  // receives the two facts derived from it (`mergeDragActive`,
  // `isValidTarget`) through the bridge instead, so there is exactly one
  // derivation.
  draggingParty = null,
  onSplit,
  onMerge,
  onSwap,
  savingMerge = false,
  unplacedParties = [],
  onPlaceParty,
  onOpenParty,
  sessionType = '',
  maleOnly = false,
  jotformFilings,
  onOpenWriteIn,
  partyNoteSlots,
}: LodgingUnitCardProps & DndBridge) {
  const { unit, parties, consent } = slot
  const isAdult = isAdultSessionType(sessionType)
  // Suppressed for a write-in ONLY on this card (kindred#2252). The chip and
  // the well's `WriteInCard` below said the same thing twice — the occupant's
  // own name, once as a slate "Write-in" chip and once spelled out in the
  // well — and the well is the one that actually names them, so the chip is
  // redundant here. `MapUnitPopover` since dropped it too (kindred#2499, owner
  // ruling: staff bunk on the board, the map is for visibility and checks), so
  // NO surface draws "Write-in" now — see `writeInBadgeApplies` for why the arm
  // nevertheless stays in `reservationBadge`.
  /*
   * ⚠️ `reservationBadge` IS NO LONGER READ HERE, and every one of its arms is
   * a ruling rather than an omission (vocabulary §3).
   *
   *   `Building`  — cut 2026-08-19, owner ruling.
   *   `Staff`     — cut. All staff units fail `isPlanningInventory`, so no
   *                 staff card is ever drawn on this board.
   *   `Released`  — cut with the whole release workflow: it needs a staff unit
   *                 or an existing override, and `lodging_availability` is
   *                 empty in every year.
   *   `Write-in`  — already suppressed here since kindred#2252, because the
   *                 `WriteInCard` in the well names the occupant.
   *
   * With all four gone the function draws NOTHING on a board card, so the
   * render site is deleted rather than left standing and quiet. The function
   * itself is untouched, and `MapUnitPopover`'s header and its collapsed grid
   * cell still call it — but for `Building`/`Staff`/`Released` ONLY.
   * kindred#2499 gated `Write-in` off there too, so that arm now draws on no
   * surface at all; the map names the occupant instead.
   */
  // On every unit this card can be a SLOT for, which includes a COMBINED
  // container and excludes a split one.
  //
  // Suppressing it on containers wholesale was the first version and was
  // exactly backwards: a split container gets no card at all (`dragPlacement`
  // rejects it as a drop target, and `unitLevel` fans down past it), so the
  // only container that ever reaches this component is a combined one — the
  // whole-house let, which IS the slot staff place into. That is precisely
  // where the owner's ruling lives: two households on one container is a
  // legitimate share, so the whole-house card is the card that most needs to
  // say so. The guard remains as belt-and-braces for the split case rather
  // than being dropped, since nothing here enforces how the card is mounted.
  const isSplitContainer = unit.is_container === true && unit.is_combined !== true
  /*
   * ★ `Sharing unset` BECAME `Reconfirm space`, AND THE GATE MOVED COLUMNS —
   * ruling 23, and the gate is the substance of it.
   *
   * The old chip fired on `shareability`, where every registry row is
   * classified and none is unset. It could not appear.
   * Keyed on `is_confirmed` it becomes the mark staff actually want — "nobody
   * has checked this cabin this season" — and it goes live the moment
   * kindred#2500 makes a new year start unconfirmed: every unit flagged at
   * season start, worked down as staff check them. Today it draws on nothing,
   * because every production unit is confirmed.
   *
   * `shareabilityBadge` itself stays in `unitBadges.ts` for `MapUnitPopover`,
   * which still draws `Shared OK` — a permission that has to be legible on a
   * surface with no card geometry to imply it.
   */
  const needsReconfirm = unit.is_confirmed === false
  /*
   * ⚠️ THE WHOLE SPACE, NOT THE CONTAINER ROW (owner ruling 2026-08-20). This
   * read the RAW `unit.sleeps`, which under kindred#2041's delta ruling is a
   * container's beds in space belonging to no single room — the corridor, not
   * the house. Every production container records 0 there, which the API maps
   * to `null`, so every combined house drew `3/—` — "capacity not recorded" —
   * about a building whose rooms are measured and whose beds the backend has
   * summed since #2041.
   *
   * The Assign modal opened FROM this card said "4 of 7 beds free" at the same
   * moment. The card was the last reader of the raw value on the board:
   * `countUnmeasuredSpaces` and `mapModel`'s peek already read this one.
   *
   * The ruling states both halves: *"the card should always show the
   * denominator of total possible sleeps — whether that is a leaf, or a
   * container sum. The modal is always the available diff."* So this figure is
   * capacity and the modal's is the remainder, deliberately, and neither is the
   * other made consistent.
   *
   * ⚠️ A NO-OP FOR EVERY LEAF: `effectiveSleeps` short-circuits on anything
   * that is not a container and returns `unit.sleeps` unchanged, so every
   * leaf row draws exactly what it drew before. It also keeps the
   * refusal — one unmeasured ACTIVE room leaves the whole total `null` rather
   * than summing what happens to be measured.
   */
  const capacity = effectiveSleeps(unit, units)
  const capacityKnown = capacity !== null
  /*
   * What this card's occupancy is JUDGED against (kindred#2765). On a family
   * weekend that is `capacity` itself and nothing below moves. On an adult
   * weekend a shared cabin is judged against 8 guests and every other unit
   * makes no claim at all (`limit: null`) — `adultCapacity.ts` carries the
   * table. `capacity` stays the BEDS, which the adult figure still prints.
   */
  const claim = occupancyClaim(unit, capacity, isAdult)
  /*
   * The bed types under the name, ADULT WEEKENDS ONLY (kindred#2858, owner
   * ruling 2026-12-23 from a full-page mock). Guests there ask for a kind of
   * bed, and no capacity figure answers that. Always visible, no hover, and
   * absent when no beds are recorded. A house's rooms can hold more kinds than
   * one line fits; it wraps rather than cutting one off.
   */
  const bedLine = isAdult ? bedWords(effectiveBeds(unit, units)) : ''
  /*
   * How full the room is. The corner figure used to be CAPACITY alone, so the
   * card read identically whether the room was empty or full.
   *
   * `spanWidth` is why this is not simply a sum. A party holding several rooms
   * is drawn on each of them (#2010, which #2040 left alone), so the same
   * people appear on more than one card and no per-room split exists to divide
   * them by. The count still stands — over-stating reads as "look at this",
   * where dropping the party would read as "room for more" — but the
   * over-capacity CLAIM is withheld, because a household spread across two
   * rooms it needs is not over anything.
   */
  const { occupants, spanWidth } = slotOccupancy(slot, units)

  /*
   * What the write-ins covering THIS card take from it (kindred#2503) —
   * `writeInDemand`'s own doc in `writeIn.ts` carries the full arithmetic;
   * this card is one of its readers, not a second copy of the rule. Only
   * `sized` is read here; the `usable`-not-`known` reading of the free-bed
   * arithmetic lives in `unitDragCapacity` (`needsFit.ts`).
   */
  // Against `claim.limit`, not `capacity`: identical on a family weekend; on
  // an adult one `writeInDemand` charges an unsized write-in one guest.
  const { sized: writeInPeople } = writeInDemand(claim.limit, coveringWriteIns(unit), isAdult)

  // `capacity` rather than `capacity ?? 0`: TypeScript narrows it through
  // `capacityKnown`, which is an aliased `!== null` check, so the fallback is
  // unreachable and eslint's type-aware rule says so.
  //
  // Compared against `occupants + writeInPeople`, not `occupants` alone,
  // since kindred#2503: `sized` (`writeInPeople`) is deliberately UNCAPPED
  // (`writeInDemand`'s doc) precisely so a hand-typed write-in count above
  // the room's own beds drives this same red figure, the way an over-full
  // placement always has.
  //
  // `claim.limit` is `capacity` on a family weekend; on an adult one it is the
  // 8-guest ceiling on a shared cabin and `null` — no claim, never red —
  // everywhere else (kindred#2765).
  const overCapacity =
    claim.limit !== null && spanWidth === 0 && occupants + writeInPeople > claim.limit
  // The "N families" count chip below: a true statement about the CARD
  // regardless of which rooms anyone actually holds, so it stays keyed on
  // the card's whole party count.
  //
  // The OPEN QUESTION that used to sit here (PR #2119 review, 2026-08-08) —
  // whether the shared-space ring should follow `consent`'s overlap-aware
  // definition rather than this slot-wide count — was ANSWERED on 2026-08-09
  // by striking the ring outright (kindred#2179). The owner's reasoning went
  // past the definition: "the overlap aware should understand disjoint means
  // no shared bedroom, so don't do the overlap glow, it is nonsensical", and
  // then — since the ring lit the units built to hold several families —
  // "let's strike that". The `N families` COUNT CHIP that inherited
  // `parties.length > 1` afterwards is struck too (kindred#2072): it counted
  // what the well already shows by drawing that many cards. Nothing left on
  // this card reads a slot-wide party count, and nothing that judges a SHARE
  // ever did — `consent` goes through `overlappingPartyKeys` below.
  // Each FamilyCard's own "did not request sharing" chip, in contrast, must
  // be a true statement about that ONE party — whether it shares a ROOM with
  // somebody, not merely a merged card. Same overlap definition `consentFlag`
  // uses (`overlappingPartyKeys`), passed the same `units` so the container
  // expansion is identical too: the slot flag and the per-card chip can never
  // answer "do these two overlap" two different ways.
  const overlappingKeys = overlappingPartyKeys(parties, units)

  /*
   * ⚠️ `wholeBuildingHolders` IS NO LONGER READ HERE, and the absence is a
   * ruling (kindred#2072, vocabulary §3 "Earlier cuts, still struck").
   *
   * #2008's `Whole building` chip is struck from the family card: staff know
   * which placements take a house, and the chip cost one of the widest slots
   * in a row that now has to fit up to four need glyphs. The helper itself
   * stays in `boardLayout.ts` — `LodgingMap` and `MapUnitPopover` still draw
   * the chip, on a surface where the card's own geometry says nothing about
   * containment.
   */

  // Merging is promotion to the parent, so a parentless room offers nothing
  // to promote it to — the handle is ABSENT, not merely disabled.
  const hasParent = (unit.parent_code ?? '').length > 0
  const showMergeHandle = canMerge && hasParent
  /*
   * The inverse control, on the combined card itself.
   *
   * `is_container` is part of the gate, not decoration: the API resolves
   * `is_combined` for EVERY row, leaves included, so a leaf can carry a stale
   * `default_combined: true`. The admin form now clears it when "is a
   * building" is unticked, so nothing writes that combination any more — but
   * rows saved before it did still hold it and no migration went back for
   * them, which is why the gate stays. Splitting a room into rooms it does not
   * have is not an operation, so the control is absent rather than offered and
   * then failing.
   *
   * Hoisted out of the JSX by kindred#2072 because the FOOTER now needs to
   * know whether it has anything to draw before it draws itself.
   */
  const showSplitControl =
    canMerge && unit.is_container === true && unit.is_combined === true && onSplit !== undefined

  // Read through `writeInEntries` rather than as an inline
  // `family_available_override === false`, which is what this was until
  // kindred#2078. Three consumers on this card shared that expression under
  // the name `held`, and one of them — #2093's open-tint gate below — was
  // using it as a PROXY for "is somebody in this room". Naming the fact once
  // is what let the proxy be retired in ONE place: kindred#2382 split
  // occupancy into its own scenario-scoped table, and that field now answers
  // the staff↔family role alone. Had the three consumers kept the inline
  // spelling, the split would have had to find all three.
  //
  // A LIST since kindred#2381. A merged container draws in place of its rooms,
  // so every write-in beneath it lands on this card — several of them on one
  // 2026 building — and each entry pairs the occupant with
  // the row that holds it, so the card's own X can name that row and no other.
  const writeIns = writeInEntries(unit)
  // Renamed from `held` with kindred#2432, and the rename is the point: this
  // says WHO IS IN IT and no longer says the space is shut. Every surviving
  // reader below is one that genuinely wants "somebody is already in this
  // room" — the em-dash occupancy figure and the open-space to-do tint — and
  // none of them is a refusal.
  const writtenInto = writeIns.length > 0
  // Who is in which room, once a building drawn as one card holds more than
  // one occupant (kindred#2458). Families and write-ins alike, or neither.
  const roomNames = writeIns.length + parties.length > 1 ? roomNamerFor(unit, units) : () => ''

  // Whether THIS card's Assign modal is open. Per-card state rather than
  // board-level: the modal names one cabin and writes to one cabin, and
  // hoisting it would make every card re-render when any card opened one.
  const [assignOpen, setAssignOpen] = useState(false)

  /*
   * THE AMENITY-CAP HOVER CUE — refs, not state, matching `amenityCapCue.ts`'s
   * own kill()-not-pause discipline: a re-hover must start clean, which state
   * plus a re-render cannot guarantee mid-tween the way a direct DOM/GSAP
   * call can. `amenityCueRef` is null on any card whose row never overflows
   * (≤3 marks) — the JSX below only ever attaches it to the trailing icon's
   * wrapper when `overflowAmenityMarks.length > 0`, so the handlers here are
   * no-ops on every other card.
   */
  const amenityCueRef = useRef<HTMLSpanElement | null>(null)
  const amenityCueBreathRef = useRef<AmenityCapCueBreath | null>(null)

  const handleAmenityCueCardEnter = useCallback(() => {
    if (!amenityCueRef.current) return
    amenityCueBreathRef.current = startAmenityCapCueBreath(amenityCueRef.current)
  }, [])

  const handleAmenityCueCardLeave = useCallback(() => {
    amenityCueBreathRef.current?.kill()
    amenityCueBreathRef.current = null
  }, [])

  // A card can unmount mid-breathe (a re-solve, a scenario switch) without
  // ever firing `mouseleave` — the same leak `useShareEmphasisBurst.ts`
  // guards against for its own burst. `kill()`, never pause, same reason.
  useEffect(
    () => () => {
      amenityCueBreathRef.current?.kill()
      amenityCueBreathRef.current = null
    },
    []
  )

  /*
   * Which of the three mutually-exclusive RING states wins — see
   * `RING_CLASSES` above for why they compete for one slot, why the fourth
   * was struck, and why dimming/dashing are handled separately, additively,
   * below rather than folded in here.
   *
   * Highest wins, and every check below assumes every state above it false:
   *   1. an active drop target — dragging a family onto it, or a card onto
   *      its merge-sibling. The placement affordance has to read clearly
   *      even over a flagged room.
   *   2. the consent flag (#1926) — a household sharing without having
   *      agreed to.
   *   3. plain — neither of the above.
   */
  const ringState = resolveRingPrecedence({
    dropTarget: isUnitOver || isMergeOver,
    consentFlagged: consent !== null && consent.notAsked !== true,
  })

  /*
   * An invalid merge target mid-drag: dims the card so a doomed drop is not
   * attempted, as summer's `isValidDropTarget()` does for gender. Additive
   * rather than a `ringState` of its own — dimming and, say, the consent
   * amber accent are ORTHOGONAL CSS properties (`opacity`/`pointer-events`
   * vs `border-color`/`box-shadow`) with no reason to be mutually exclusive.
   * Pre-refactor, the two used to co-render; folding them into one exclusive
   * `cardState` string silently dropped that.
   *
   * It suppresses no ring at all now. The one it used to — `shared`'s inline
   * `boxShadow` — is struck (kindred#2179), and consent's Tailwind ring has
   * always stayed lit through the dim because it warns about something the
   * merge drag did not cause and that will still be true once the drag ends.
   */
  const dimmed = mergeDragActive && !isValidTarget

  /*
   * An empty room — the master sheet's "open" case (#2093). Additive for the
   * same reason as `dimmed`: `border-style` (the dashed outline) doesn't
   * compete with `border-color` or `box-shadow`, so an empty room dragged
   * over, or caught in someone else's invalid merge drag, keeps its dashed
   * edge AND whichever ring/dim state is active, rather than losing one to
   * the other.
   */
  const dashed = parties.length === 0

  // The one piece of `dashed` that is NOT unconditionally additive — see
  // `RING_CLASSES`'s doc above for why the open-space forest tint has to
  // stand down specifically against `dropTarget`'s own `bg-primary/5`, both
  // being `background-color`. An empty room mid-hover shows the drop ring's
  // own wash, not its own tint.
  //
  // Owner ruling 2026-08-09 (#2093): HIGHLIGHT an open space with a
  // low-saturation forest tint, not the grey `bg-muted/25` this used to be —
  // grey is the visual language of "deactivated", the opposite of what the
  // one state most wanting staff action should say. `--primary` IS the
  // board's forest hue (index.css), so this reuses the identical token
  // `dropTarget` above already spends at `/5`, just at resting-state
  // strength — the two are close ON PURPOSE and never co-render, which is
  // exactly what this gate enforces. The tint is a RESTING-STATE signal:
  // suppressed the instant this card becomes an active drop target, same as
  // the old wash was.
  //
  // `!writtenInto` is the second gate, and it SURVIVES kindred#2432 on a
  // reason that changed underneath it — which is exactly the kind of gate that
  // gets deleted by accident, so read this before touching it.
  //
  // It used to mean *this cabin may not be filled*: a write-in refused
  // placement outright, so painting it forest sent staff at the one room they
  // could not use. That reason is gone — a written-into cabin now takes a
  // family like any other. What remains is the predicate this gate was always
  // really about: EMPTY and OPEN are different questions, and a room somebody
  // is already sleeping in is not empty. The tint says "the remaining work is
  // HERE", and a cabin with an occupant in its well is not where the remaining
  // work is, even though a second party may now join them.
  //
  // The dashed EDGE still applies to it, being structural rather than an
  // invitation, and that split is unchanged.
  //
  // Keyed on the OCCUPANT SIGNAL, never on the occupant's NAME being filled
  // in: a write-in nobody named still puts somebody in the room, and gating on
  // the name would hand exactly that room back to the to-do marker.
  const openMarkerActive = dashed && !writtenInto && ringState !== 'dropTarget'

  /*
   * The corner figure, and the sentence behind it (kindred#2078, kindred#2503).
   *
   * A write-in with nobody else in the room AND no recorded size reports the
   * em dash rather than a count: it occupies wholesale, so any digit here
   * would assert something nobody recorded. A card carrying a placement, a
   * sized write-in, or both prints the real total — `occupants +
   * writeInPeople` — because that states people the board actually knows
   * about.
   *
   * ⚠️ kindred#2439 (optional write-in headcount) IS CLOSED BY THIS. It used
   * to be true that the write-in's own party could never contribute here at
   * all — `lodging_write_ins` carried `occupant_name` and `note` and no
   * count — which is what made the routine "write-in plus a placement" case
   * (since kindred#2432) understate a shared space. kindred#2503 gave the row
   * a `party_size`, so the write-in's own party contributes here whenever
   * somebody recorded it, and contributes NOTHING when nobody did — which is
   * the state every production row is in today, so nothing on
   * the board moves on day one.
   *
   * `writeInPeople` is `writeInDemand`'s `sized`, never `consumed`: the
   * numerator states RECORDED people only. Never the wholesale fallback (a
   * headcount nobody wrote down — exactly what the em dash exists to
   * refuse), and never an ancestor's count (a fact about the house; printing
   * it on both halves of a split house would spend one party twice).
   */
  //
  // NEVER ON AN ADULT WEEKEND (kindred#2765, scan D8). There every
  // non-ancestor write-in is at least one guest in `sized`, so a written-into
  // card reaching zero is a split-house ROOM covered only by its house's row
  // — one guest somewhere in the house, not a claim on every room of it. The
  // room prints its real count and names the house instead (`houseWriteIn`).
  const writtenIntoAtZero = writtenInto && occupants + writeInPeople === 0
  const wholesaleWriteIn = !isAdult && writtenIntoAtZero
  const houseNames = [
    ...new Set(writeIns.filter((w) => !w.source.isOwn).map((w) => w.source.unitName)),
  ].join(', ')
  const houseWriteIn = isAdult && writtenIntoAtZero && houseNames !== ''
  const occupancyFigure = wholesaleWriteIn ? '—' : String(occupants + writeInPeople)

  /*
   * kindred#2212 stage 1: why headcount and bed count can disagree.
   *
   * `occupants` above is a BED count -- `slotOccupancy` sums `partySize`,
   * which reads the server-reported `party_size` and falls back to headcount
   * only when nothing was reported. The reader never sees the NAMED headcount
   * anywhere else on this card, so when the two numbers diverge the card goes
   * quiet about why: a child under 18 months (`INFANT_BED_EXEMPT_MONTHS`,
   * `api/constants/lodging.py`) does not consume a bed.
   *
   * Deliberately built from `partyHeadcount` (named adults + every child)
   * against the already-computed `occupants` (bed count), NEVER from
   * `PartyChild.age` directly -- that field is CampMinder `yy.mm` and carries
   * a `0.0` UNKNOWN-AGE SENTINEL, not a newborn's age (kindred#2212). Reading
   * age here would silently sweep that sentinel in as a false "infant". This
   * formula never looks at age at all, so the trap cannot fire: a party whose
   * reported beds already equal its headcount contributes zero regardless of
   * what any child's `age` field says.
   *
   * When `party_size` is unreported (0/null), `partySize` already falls back
   * to `partyHeadcount` for that party, so it contributes nothing to the
   * difference here either -- no separate guard needed.
   *
   * STILL `occupants`, never `occupants + writeInPeople` (kindred#2503).
   * `totalHeadcount` sums only `slot.parties` — a write-in is not a party and
   * is never in it — so subtracting the write-in-inclusive total here would
   * charge a written-in person's own recorded size against itself as a
   * phantom infant exemption.
   */
  const totalHeadcount = slot.parties.reduce((sum, p) => sum + partyHeadcount(p), 0)
  const exemptedInfants = wholesaleWriteIn ? 0 : totalHeadcount - occupants
  const infantExemptionClause =
    exemptedInfants > 0
      ? ` · ${
          exemptedInfants === 1 ? 'an infant is' : `${String(exemptedInfants)} infants are`
        } exempt from the bed count`
      : ''

  // The sized variant of the ordinary sentence (kindred#2503): a write-in
  // with a recorded count is not wholesale any more — the branch above only
  // fires at a total of zero — so it needs its own words rather than
  // borrowing "occupies the whole room", which would be false the moment the
  // room has beds left over. Empty (and the sentence unchanged) whenever
  // nobody recorded a write-in size, which is every card today.
  const writeInClause = writeInPeople > 0 ? ` · ${String(writeInPeople)} written in` : ''
  const occupancyTooltip = houseWriteIn
    ? `Written in on ${houseNames}`
    : wholesaleWriteIn
      ? capacityKnown
        ? `Written in — occupies the whole room · sleeps ${String(capacity)}`
        : 'Written in — occupies the whole room · capacity not recorded'
      : capacityKnown
        ? `Sleeps ${String(capacity)} · ${String(occupants)} placed${writeInClause}${infantExemptionClause}`
        : `Capacity not recorded · ${String(occupants)} placed${writeInClause}${infantExemptionClause}`

  /*
   * The corner figure itself (kindred#2765). A family weekend and an adult
   * shared cabin both read `N/M` — M the beds, or the 8-guest ceiling. Every
   * other unit on an adult weekend makes no claim, so it states guests and
   * beds side by side, neutral: never red, never "0 free". As ICONS — the
   * words wrapped to two lines on the card (owner visual review 2026-09-23) —
   * with the words kept as the tooltip.
   */
  const guestCount = occupants + writeInPeople
  const cornerFigure =
    claim.kind === 'none' ? (
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        <Users className="h-3.5 w-3.5 flex-shrink-0" />
        {guestCount}
        {capacityKnown && (
          <>
            <span>·</span>
            <BedDouble className="h-3.5 w-3.5 flex-shrink-0" />
            {capacity}
          </>
        )}
      </span>
    ) : claim.kind === 'guests' ? (
      `${occupancyFigure}/${String(claim.limit)}`
    ) : (
      `${occupancyFigure}/${capacityKnown ? String(capacity) : '—'}`
    )
  const cornerTooltip =
    claim.kind === 'guests'
      ? `Up to ${String(claim.limit)} guests · ${occupancyTooltip}`
      : claim.kind === 'none'
        ? `${guestsAndBeds(guestCount, capacity)}${
            houseWriteIn ? ` · ${occupancyTooltip}` : `${writeInClause}${infantExemptionClause}`
          }`
        : occupancyTooltip

  /*
   * Beds the family in flight already holds ON THIS CARD, added back before
   * anything asks whether it fits.
   *
   * Moving a PLACED family between cabins is the board's core operation, so
   * the dragged party is routinely an occupant of some card already. Counting
   * its own beds against it makes its current cabin claim it will not fit
   * somewhere it demonstrably does — and on a shared card it is worse, because
   * the cabin it is being moved OUT of is exactly the one staff are looking at.
   */
  const dragOccupiesHere =
    draggingParty !== null && slot.parties.some((p) => partyKey(p) === partyKey(draggingParty))
  const heldHere = dragOccupiesHere ? partySize(draggingParty) : 0

  /*
   * The arithmetic below lives in `needsFit.ts`'s `unitDragCapacity` since
   * kindred#2765, which is where the adult-weekend rule reaches both marks.
   * Free beds pay for the write-ins covering this card the same way they pay
   * for a placed party's beds (kindred#2503).
   *
   * `known` is withheld on TWO conditions, and kindred#2543 narrowed the
   * second one to what it was always trying to say.
   *
   * `spanWidth > 0` — the occupant count is an upper bound, not a fact, so a
   * positive claim must not be built on it (see `slotOccupancy`). Unchanged.
   *
   * `writeInDemand`'s `usable` — is there a free-spot number to stand behind at
   * all. ⚠️ THIS USED TO BE `capacityKnown && writeInDemandKnown`, i.e. "every
   * cover on this card is sized", and that is the gate the owner struck on
   * 2026-08-29: *"it should subsume its leaf as it does today, but also
   * reflect that in the stats bar."* The board withheld both marks on a
   * partly-sized card while `free_family_spots` published a remainder for the
   * same card — the stats bar counting five free spots the board declined to
   * claim.
   *
   * The arithmetic did not move. An unsized cover still contributes the whole
   * capacity of the unit it NAMES, so what the card publishes is a FLOOR: a
   * party cannot exceed the leaf it is sleeping in, so the remainder can only
   * understate what is free, never overstate it. Withholding was guarding
   * against advertising space that may not exist, and a floor is the opposite
   * of that. The owner accepts the undercount: *"if that slightly undercounts
   * 'real' availability, staff will know that when looking over the shared
   * cabins."*
   *
   * WHAT STILL WITHHOLDS is the card nobody MEASURED — `writeInDemand`
   * returns `usable: false` there, because `consumed` comes back as 0 with no
   * capacity to subtract it from and means nothing at all. That is one of
   * `known: false`'s three meanings, and the only one the ruling leaves
   * alone; `writeInDemand`'s own doc carries the other two.
   *
   * ⚠️ `writeInDemand`'s `known` HAS NOW BECOME UNUSED, and this paragraph
   * said the opposite until the review — it claimed the Assign modal's header
   * (`capacitySentence`) and its candidate rows (`capacityVerdict`) still read
   * it deliberately, because those state facts rather than floors. The owner
   * extended the ruling to them mid-review: *"sure modal can follow the floor,
   * roll that fix in as well."* Both read `usable` now, so all four surfaces —
   * stats bar, this card, the modal header, the candidate rows — answer one
   * cabin the same way, and `writeInDemand`'s `known` gates nothing in
   * production. It is kept as the only answer to "did a human count these
   * people"; see its own doc.
   *
   * `DragCapacity.known` just below is a DIFFERENT field and is very much
   * used — it is this card's own drag-time gate, and it is built FROM
   * `usable`.
   *
   * Built ONCE, and both drag-time capacity marks read it: `resolveDragFit`
   * gates the match on it, and `hasNoRoom` reddens the figure from it. They
   * were separate inline expressions until the write-in rule had to be applied
   * to both by hand.
   */
  const dragCapacity: DragCapacity = unitDragCapacity(
    unit,
    capacity,
    { occupants, spanWidth },
    heldHere,
    isAdult
  )

  /*
   * Where the family in flight stands against this space — one `DragFit`,
   * resolved by `needsFit.ts` against the SERVER's resolved coverage rather
   * than the unit's own row. Most of the 2026 family-pool
   * containers record `has_power = 0` while every leaf beneath them has
   * power, so judging a building by the raw flag would mark
   * entirely-powered buildings unpowered. The TITLE ROW's own plug reads the
   * same resolved field since kindred#2072's T2.
   *
   * `NEUTRAL` at rest, and that is the state, not a fallback: with no family
   * in flight there is nothing to be a misfit FOR and nothing to match, and a
   * board marked all the time says nothing at all.
   *
   * ADVISORY. Nothing this value feeds touches `useDroppable`, `opacity` or
   * `pointer-events` — the shell's droppables never read it, so the drop is
   * still accepted, exactly as the comment on the party droppable in the
   * shell insists it must be.
   */
  const dragFit: DragFit =
    draggingParty === null ? NEUTRAL : resolveDragFit(draggingParty, unit, dragCapacity)

  /*
   * The N/M figure in red mid-drag: no room for the family in hand. THE SAME
   * treatment `overCapacity` already uses at rest, because it is the same
   * statement — and the figure KEEPS ITS OWN NUMBERS. The party in flight is
   * never added in, so the card goes on reporting who is actually placed.
   *
   * Every cabin without room, on every drag — including cards already hatched
   * for a requirement. The cabins it stays off are the ones `dragCapacity`
   * already declares unknowable above, so the exemption is stated once rather
   * than restated here. Narrower scopes were considered
   * and dropped on PREDICTABILITY (owner, 2026-08-21): a red that appears for
   * some families and not others makes staff reverse-engineer the rule.
   *
   * Deliberately NOT gated on the party having asked for anything. A family
   * with no requirements never moves the board out of its resting state, but
   * "you will not fit here" is still true and is the only question they have.
   */
  const noRoomForDrag = draggingParty !== null && hasNoRoom(draggingParty, dragCapacity)

  /*
   * kindred#2179's warning: a second party in a space classified for ONE.
   *
   * Read off `overlappingKeys`, never `parties.length`, so it asks about a
   * shared ROOM rather than a shared card — the distinction the struck ring
   * never made, and the reason two households in disjoint rooms of one
   * combined building do not raise it. Judged against THIS card's own unit,
   * which is the level the assignment was made at (owner ruling 2026-08-07).
   *
   * The chip this paragraph used to introduce — `One-family space` — is struck
   * (kindred#2072), along with the `isSplitContainer` gate that kept it and
   * `Shared OK` speaking about the same unit with one voice. Both marks are
   * gone from the card; what survives is `overlappingKeys` itself, which the
   * consent flag and each family card's own sharing chip still read.
   */

  /*
   * Whether this card offers to place a family from itself (kindred#2080).
   *
   * ABSENT, NOT DIMMED, in every negative case. That is a signal decision, not
   * a style one: under the board's ruled vocabulary (2026-08-09) `opacity-40`
   * MEANS refusal and is spoken for by the invalid merge target. An absent
   * control adds no fifth meaning to any channel.
   *
   * THREE gates since kindred#2432, and why each is a gate rather than a fit
   * judgement:
   *
   *   - `isSplitContainer` — `resolveDrop` rejects one as a target, and it
   *     gets no card anyway; belt-and-braces, exactly as `sharing` above.
   *   - no writer / no `canPlace` — no scenario, or no `bunking.manage`.
   *
   * ⚠️ A FOURTH GATE, `!held`, was struck by kindred#2432 and must not come
   * back. It said "a hold blocks placement outright (#2087/#2090), so offering
   * the control would name an action that writes nothing" — true only while
   * `resolveDrop` refused a written-into space, which it no longer does.
   * `resolvePickerPlacement` is a thin adapter over `resolveDrop`, so a gate
   * here that RESTATES a refusal the resolver makes is the drift that design
   * exists to prevent, and a gate that CONTRADICTS one is worse still.
   *
   * `parties.length === 0` is neither, and the distinction is the one to hold
   * on to before reading the rule above as licence to delete it: the resolver
   * ACCEPTS a second family onto an occupied card, and so does the drag. This
   * gate does not refuse that placement — it declines to OFFER it from a
   * surface whose question is "which family goes in this empty space", leaving
   * the deliberate path (drag) intact. A gate that removes an affordance
   * without removing an outcome is a scoping choice; only a gate that changes
   * what the board will accept would be the drift.
   *
   * NOT gated on the list being empty. "Everyone has a cabin" is a real
   * answer to the question the control asks, and the picker says it; hiding
   * the control instead would leave staff wondering where it went.
   *
   * ★ NO LONGER GATED ON `parties.length === 0` (owner ruling, 2026-08-18).
   *
   * It was, and the reason was sound while this box only placed families: the
   * card already holding one is not the card staff are looking to fill, and a
   * second family reaches a shareable space by drag. That reasoning does not
   * survive the box becoming the ONLY way to write somebody in. The owner hit
   * it on a merged building:
   *
   *   > "if i populate 3/4 of [a merged building], i cannot add a write in
   *   >  directly to it"
   *
   * — because the strip's "Write in" action refused an occupied card (#2090)
   * and this box was hidden by the same condition, so a partly-filled merged
   * container offered NO input at all. A container is the case that bites,
   * since its rooms lose their own cards to the merge and there is nowhere
   * else to go.
   *
   * Family rows on an occupied card are not a new claim: this control has
   * always annotated rather than refused, and every refusal on the path is
   * still `resolvePickerPlacement` → `resolveDrop`'s, inherited whole.
   */
  const canOfferPlacement = canPlace && onPlaceParty !== undefined
  /**
   * THE DIVERGENCE FROM `canPlace`, preserved from the strip's write-in.
   *
   * Who is sleeping in a cabin is a fact about the WEEKEND, not about a plan,
   * so staff must be able to record one without first creating a scenario.
   * The strip's "Write in" was gated on `canSetAvailability`, never on
   * `canPlace`, and the box that replaced it has to keep that — otherwise the
   * CampMinder mirror loses its write-in path entirely.
   */
  const canOfferWriteIn = canSetAvailability && onSetAvailability !== undefined
  /**
   * ⚠️ TWO GATES WERE STRUCK HERE AND NEITHER MAY COME BACK.
   *
   *   `parties.length === 0` — struck 2026-08-18. Coherent while this box only
   *   placed families; incoherent once it became the only way to write somebody
   *   in, because a partly-filled merged building then had no input at all.
   *
   *   `!writtenInto` — struck with kindred#2432. It refused the box on a card
   *   that already holds a write-in, which is the mirror of the same mistake:
   *   the reported case is one paper registration sharing a cabin with one
   *   placed family, and this gate blocked the second half of it.
   *
   * Together they are the "mix and match" rule: a family and a write-in may
   * share a space in either order, on a leaf or on a container, and each is
   * removed independently.
   */
  const canPickFamily = (canOfferPlacement || canOfferWriteIn) && !isSplitContainer
  // Summer's button is on empty bunks too. Most weekend spaces are empty, and a swap from one would move nobody the
  // other space's own button can't.
  const canSwap = onSwap !== undefined && hasSomebodyToSwap(slot)

  const cardStateClassName = [
    RING_CLASSES[ringState],
    dashed ? 'border-dashed' : '',
    // ONE CHANNEL, THREE STATES, mutually exclusive because `dragFit.state`
    // is one enum rather than three rules racing over a byte offset. A
    // conflict draws NO wash at all: losing the invitation is half the mark
    // and gaining the hatch is the other half.
    // `ringState !== 'dropTarget'` for the reason `openMarkerActive` carries
    // the same guard: `RING_CLASSES.dropTarget` sets `bg-primary/5`, so a
    // matching card under the cursor would put two `background-color`
    // utilities in one class list and let the emitted stylesheet order decide
    // — the byte-offset race that table exists to kill. The drop ring wins,
    // because "you are here" outranks "this cabin is like this".
    dragFit.state === 'match' && ringState !== 'dropTarget' ? 'bg-primary/20' : '',
    openMarkerActive && dragFit.state === 'neutral' ? 'bg-primary/10' : '',
    // `background-image`, which competes with no other channel on this card.
    dragFit.state === 'conflict' ? NEEDS_HATCH_CLASSES[dragFit.severity] : '',
    dimmed ? 'pointer-events-none opacity-40' : '',
  ]
    .filter(Boolean)
    .join(' ')

  /*
   * NO STATE TOUCHES THE TITLE (owner, 2026-08-21).
   *
   * #2093 coupled the forest wash and a bold primary title to one flag so the
   * two halves could not drift apart. The title half is simply gone — for the
   * open marker and for the match alike — leaving the card's type at ONE
   * weight and ONE colour in every state. `background-color` is the only
   * channel the open marker speaks now, which is what lets the drag-time
   * states share it without a race.
   */
  const titleClassName = 'text-foreground font-semibold'

  /*
   * THE AMENITY MARKS — seven possible, capped at 3 always (kindred#2327
   * follow-up, docs/plans/2026-08-31-mockup-icon-crowding.html LOCAL ONLY,
   * "Option C"). Each PRESENCE boolean below is UNCHANGED from before the
   * cap existed; only what happens once more than 3 are present is new, so
   * every mark's own reasoning stays with its boolean rather than moving to
   * a generic renderer that would say nothing about any one of them.
   *
   * ⛔ NO "+N" CHIP. Measured (mockup "Option B") to eat back exactly the
   * space the cap saved and re-break this row's own T2 failure — two
   * lettered cabins, `Willow Downstairs A` / `Willow Downstairs B`, truncating to
   * the identical illegible prefix at the board's 280–292px column band.
   * The fix is Option C instead: cap at 3, no chip, everything the cap
   * dropped behind an icon-only hover/focus popover on the last icon shown.
   */

  /* PRESENCE, AND NEVER WHICH KIND (ruling 2). The meta row spelled
     this out as `Bath Private` / `Bath Shared`; the CampMinder question
     behind the family's flag asks for "a bathroom that doesn't require
     you to leave your cabin", which is `bathroom != 'none'`, and a
     shared unit satisfies it as fully as a private one. Of the 6
     private units, 5 are staff housing no weekend has ever released —
     so the distinction is one no staff member on this board can act on.
     Vocabulary §4 carries the full correction.

     ⚠️ THE ONE-RELEASE GAP THIS USED TO NAME IS CLOSED. It said
     kindred#2501 was "the matching fix to the family-side RULE, which
     still grades exclusivity for one more release" — #2501 has landed,
     and `needGlyphs.bathroomCoverage` now maps `'shared'` and
     `'private'` alike onto the met arm. This mark and the family glyph
     read one axis. Only the COLUMN name (`needs_private_bathroom`)
     still lags, which is a named follow-up. */
  const bathroomMarkPresent =
    unit.bathroom !== undefined && unit.bathroom !== 'none' && unit.bathroom !== 'unknown'

  /* `power_coverage`, NEVER the raw `has_power` — see `needsFit` above.
     The raw flag drew no plug on entirely-powered buildings, and
     T2 would have made that the first thing staff read.

     PRESENCE again, so `some` draws the plug: the mark says the
     building offers power somewhere. Whether it reaches a particular
     family is the need glyph's question, and `needsFit` already grades
     `some` as the softer misfit on the drag hatch. */
  const powerMarkPresent =
    (unit.power_coverage ?? 'unknown') !== 'none' &&
    (unit.power_coverage ?? 'unknown') !== 'unknown'

  /* NO DEMAND COUNTERPART, and that is measured rather than assumed: no
     2026 housing narrative mentions air conditioning, where plenty name
     a bathroom, CPAP power or a fridge — so the same
     scan that found the others found none of these. It stays because
     staff place against it; what it gets no glyph for is family DEMAND.
     The `Snowflake` mark is the UNIT's own amenity mark and still
     draws on the title row — it is the paired demand glyph, the one
     that would say a family asked for this, that nothing mints.

     ⚠️ `ac_coverage`, NEVER THE RAW `has_ac` — kindred#2502, and the
     LAST of this row's three marks to move. The plug above it made the
     same move at kindred#2072 for the same reason, and the server's own
     count is the measurement: `_resolve_ac_coverage` records that about
     half the production containers carry `has_ac = 0` with AC-bearing
     rooms, so the raw read drew no snowflake on buildings that
     are air-conditioned throughout.

     It was also a CONTRADICTION rather than only an omission. #2502
     named three surfaces reading this field raw; `MapUnitPopover` and
     `AssignFamilyModal` both moved, so the modal a staff member opens
     FROM this card listed "air conditioning" while the card behind it
     drew nothing — the same disagreement kindred#2501 closed on the
     bathroom axis, one dimension over.

     PRESENCE, so `some` draws it, exactly as the plug does: the mark
     says the building offers AC somewhere. There is no need glyph to
     disagree with that here, because AC has no demand side at all.

     ⚠️ ALSO THE FIRST MARK THE CAP DROPS, on the owner's own priority
     order (`amenityCap.ts`'s `AMENITY_PRIORITY`) — no 2026 housing
     narrative asks for it, so it is the least staff need this row can
     lose. */
  const acMarkPresent =
    (unit.ac_coverage ?? 'unknown') !== 'none' && (unit.ac_coverage ?? 'unknown') !== 'unknown'

  /* `fridge_coverage`, NEVER the raw `has_fridge` — kindred#2327,
     and the same move `power_coverage` and `ac_coverage` already made
     above, for the same reason: a container's own row describes the
     container, not its rooms. `MapUnitPopover.tsx` already draws this
     mark (`Refrigerator`, reading `fridge_coverage`), so this card was
     the one surface disagreeing with the map it sits behind — the
     same contradiction kindred#2502 closed on the AC axis, one
     amenity over. `has_fridge`/`fridge_coverage` themselves are not
     new here — kindred#2224 and kindred#2462 already ship them; this
     is only the card catching up to what the map already shows.

     PRESENCE, so `some` draws it, matching the plug and the
     snowflake: the mark says the building offers a fridge somewhere,
     never which room. No half-fill for `some` — the 2026-08-18
     ruling that asked for one was never built anywhere else in this
     row, and a half-fill here alone would read on a different axis
     than the other three marks beside it. */
  const fridgeMarkPresent =
    (unit.fridge_coverage ?? 'unknown') !== 'none' &&
    (unit.fridge_coverage ?? 'unknown') !== 'unknown'

  /* `heat_coverage`, NEVER the raw `has_heat` — kindred#2327, and the
     same move power/AC/fridge already made above: a container's own
     row describes the container, not its rooms. Owner ruling
     2026-08-17: heat and AC are TWO icons, not one combined
     "temperature control" mark, because `has_ac` is a strict subset of
     `has_heat` on the 2026 snapshot (some rooms are heated but not
     cooled) and folding them would hide that.

     PRESENCE, exactly like the three marks before it: `some` draws the
     mark — no half-fill, matching this row's shipped grammar rather
     than the half-filled glyph a 2026-08-18 ruling once proposed and
     that was never built anywhere on this card.

     ⚠️ THERMOMETER, NOT A FLAME, and the distinction is a real one in
     the schema. `has_space_heater` is a SEPARATE column from `has_heat`
     (more rows carry it on the 2026 snapshot) and the admin registry draws
     THAT one with the flame — portable heat — while built-in heat gets
     the thermometer. A flame here would mean one thing on this card and
     a different thing in the form staff confirm from. */
  const heatMarkPresent =
    (unit.heat_coverage ?? 'unknown') !== 'none' && (unit.heat_coverage ?? 'unknown') !== 'unknown'

  /* NEGATIVE MARK — the only one in this row. Drawn when the unit is
     NOT weatherized, rather than when it has an amenity. Owner ruling
     2026-08-18 (kindred#2327) called for "a struck-through icon" here
     on purpose: the fact worth a staff member's attention is the
     warning, not the amenity — some production units are not
     weatherized, and a family placed expecting insulation a building
     does not have is the failure this mark exists to prevent.

     `CloudOff`: no dedicated "weatherized"/"insulated" glyph exists in
     lucide-react, so this is a deliberate choice rather than a
     pre-existing one, made because no negative-mark precedent existed
     anywhere on this card to follow instead (see kindred#2646 PR
     comment). It reads as "no protection from the weather", which is
     what "not weatherized" means, and — unlike every positive glyph in
     this row — the icon itself is LITERALLY struck through (a
     diagonal line crosses the glyph), which is the ruled treatment,
     without inventing a second rendering mechanism (compositing an
     icon with a manual slash) this card has never used.

     THE CONDITION IS THE AND-POLICY'S COMPLEMENT, not the OR-policy
     every positive mark above uses. `power_coverage` etc. draw on
     `!== 'none'` — presence anywhere is enough to assert "the building
     has this". This mark asserts an ABSENCE, so it draws on
     `!== 'all'`: `'none'` (nothing weatherized) and `'some'` (a mix)
     both leave a room a family could land in unweathered; only `'all'`
     (fully weatherized) draws nothing. `'unknown'` still draws
     nothing either way — the same never-claim-from-nothing-recorded
     discipline every other mark in this row keeps, just read from the
     other side of the assertion.

     ⚠️ MOVED FROM 2ND TO 6TH IN CAP PRIORITY (owner's corrected order,
     2026-08-31). Staff's stated scan order is bathroom/power/fridge
     first; this mark keeps its full value as a warning, it is simply
     not what staff scan for second — see `amenityCap.ts`'s own doc. */
  const notWeatherizedMarkPresent =
    (unit.weatherized_coverage ?? 'unknown') !== 'all' &&
    (unit.weatherized_coverage ?? 'unknown') !== 'unknown'

  /* `ramp_coverage`, NEVER the raw `is_accessible` column and NEVER
     `has_ramp` — kindred#2327/kindred#2646, the owner's follow-up ask
     on this same PR ("the wheelchair icon for the locations that are
     'is accessible'"). `MapUnitPopover.tsx` already draws this exact
     mark (`Accessibility` icon, `Step-free` label) — reused verbatim
     here so the card and the popover a staff member opens FROM it
     agree, the same contradiction-closing move the fridge mark made
     against the same popover earlier in this file.

     ⚠️ NOT THIS ROW'S OR-POLICY. Every other positive mark above
     draws on PRESENCE (`!== 'none' && !== 'unknown'`, so `some` draws
     the full icon — no half-fill). Step-free draws on `=== 'all'`
     instead, and that is not a new policy invented for this card: it
     is `MapUnitPopover.tsx`'s own documented exception, carried over
     rather than re-litigated — "the ONE DIMENSION that needs `all`
     rather than `offers`", because a ramp one room over is not a ramp
     a wheelchair user in a DIFFERENT room can use, unlike a fridge or
     an AC unit one room over. Presence would draw the wheelchair icon
     on a `some`-graded building — inviting exactly the placement that
     lands a wheelchair user in the one room without a ramp. */
  const stepFreeMarkPresent = (unit.ramp_coverage ?? 'unknown') === 'all'

  /**
   * The full set this card would draw with no cap at all, in the row's own
   * RENDER order — `AMENITY_RENDER_ORDER`, unchanged from before the cap.
   */
  const presentAmenityMarks: Array<AmenityMark<AmenityMarkKey>> = AMENITY_RENDER_ORDER.filter(
    (key) =>
      ({
        bathroom: bathroomMarkPresent,
        power: powerMarkPresent,
        ac: acMarkPresent,
        fridge: fridgeMarkPresent,
        heat: heatMarkPresent,
        'not-weatherized': notWeatherizedMarkPresent,
        'step-free': stepFreeMarkPresent,
      })[key]
  ).map((key) => ({ key, node: key }))

  /**
   * `amenityCap.ts`'s own doc covers the algorithm; here it is enough to say
   * `visibleAmenityMarks` is what the row draws and `overflowAmenityMarks`
   * is what the popover exists for. Both are empty-safe: a card with ≤3
   * marks gets `overflow: []` and renders exactly as it did before this cap
   * existed — no wrapper, no Tooltip, no cue.
   */
  const { visible: visibleAmenityMarks, overflow: overflowAmenityMarks } =
    capAmenityMarks(presentAmenityMarks)

  return (
    <div
      data-unit-card
      data-unit-code={unit.code}
      // ABSENT rather than `"fits"` when there is nothing to say, so the
      // attribute is a mark rather than a per-card verdict log — and so
      // `exactOptionalPropertyTypes` keeps it out of the DOM entirely.
      //
      // No ARIA counterpart, deliberately: this is a drag-state affordance,
      // and the board registers Mouse and Touch sensors only, so there is no
      // keyboard drag for a screen reader to be mid-way through. The roster's
      // own `attentionSections` is where the same fact is stated in text.
      {...(dragFit.state === 'conflict' ? { 'data-needs-fit': dragFit.severity } : {})}
      ref={setCardRef}
      // The amenity-cap hover cue — see the refs/handlers above. A no-op on
      // every card whose row never overflows, because `amenityCueRef` is
      // never attached to anything on those cards.
      onMouseEnter={handleAmenityCueCardEnter}
      onMouseLeave={handleAmenityCueCardLeave}
      // No inline style at all now. The area's top edge went with the
      // 2026-08-21 ruling — §3.10's hue is carried by the section header dot,
      // which is where the grouping actually happens, so the card's border is
      // a constant in every state. No `boxShadow` here either: `.card-lodge`'s
      // own elevation and its
      // `:hover` lift are both the `box-shadow` property, and an inline value
      // beats a stylesheet rule outright, so the struck ring was silently
      // flattening every shared card's hover.
      /*
       * `.card-lodge` is summer's card chrome, not a lookalike — the same
       * class `BunkCard` wears (CLAUDE.md §4, "Family Camp Models Summer").
       * It carries `bg-card`, `rounded-2xl`, a 2px border, the two-layer
       * lodge shadow and the hover lift. This card used to hand-roll
       * `bg-card rounded-xl border`, which is the same idea minus the shadow
       * and the hover — so it read as a table row rather than a card.
       *
       * Every utility below outranks `.card-lodge` itself regardless of
       * string order — it lives in `@layer components`, so `cardStateClassName`
       * always beats its `border-border` and `border-primary/50` hover. What
       * is NOT order-independent is `RING_CLASSES`' entries against EACH
       * OTHER, which is exactly why `ringState` above picks one rather than
       * concatenating four; the dashed/dimmed fragments alongside it are
       * additive on purpose (see their own comments) and never race anything
       * in this table. The hue top edge USED TO BE a separate inline style
       * that outranked all of it; it is gone (2026-08-21), so these borders
       * now reach the top edge too. §3.10's channel did not move underneath —
       * it left the card entirely, for the section header's dot.
       *
       * NO `hover:shadow-lodge-lg` HERE, though `BunkCard` carries one. That
       * class is inert: `.shadow-lodge-*` are hand-written rules in `@layer
       * utilities`, not Tailwind `@utility` declarations, so v4 emits no
       * `hover:` variant of them — verified in the browser, where no selector
       * matching `hover.*shadow-lodge` exists in any of the 3,373 loaded
       * rules. Summer's hover lift comes entirely from `.card-lodge:hover`,
       * which this card already has. Copying the class would have propagated
       * a no-op by imitation, which is the `forest-950` failure (#1894) that
       * CLAUDE.md §4 names by name.
       *
       * ⚠️ THE PADDING AND THE GAP ARE DELIBERATELY **NOT** SUMMER'S, AND THIS
       * PARAGRAPH USED TO SAY THE OPPOSITE — B·1, kindred#2072.
       *
       * It read: "`gap-3` is summer's 12px row rhythm (`BunkCard` separates
       * header, bar and roster with `mb-3`). This ran at a flat 8px, which
       * left the title sitting on top of the amenity row." Both halves were
       * true when written, and the second one is what has changed: T2 lifted
       * the amenities onto the title row, so there is no amenity row left for
       * the title to sit on top of.
       *
       * The divergence is TOPOLOGY, not taste, which is the bar CLAUDE.md §4
       * sets. A summer bunk card holds 10–14 campers, so 16px of padding and a
       * 12px rhythm are a small fraction of a tall card. A lodging card holds
       * nothing, one party, or occasionally two — at `p-4` the chrome was most
       * of an empty card, and most live cards are empty. The review artifact
       * measured `p-2.5 px-3` plus `gap-2` at 148px off the board, 8.3%, and
       * with B·2's dropped well min-height about −15% of column height — the
       * two were measured together and found perfectly additive.
       *
       * ⚠️ DRIVEN IN A BROWSER AFTERWARDS THE WHOLE STAGE LANDS BIGGER: the
       * 2026 board's scroll height goes 7000px → 5286px (−24.5%) and the sum
       * of its card heights 19937px → 14373px (−27.9%). The difference is
       * not padding — the mock measured the geometry alone, where the shipped
       * change also removed the empty-state sentence, the meta row and five
       * chips. The card is shorter because it SAYS LESS, and only secondarily
       * because it is tighter.
       *
       * `px-3` rather than a flat `p-2.5`: the horizontal squeeze is what the
       * ~244px inner width can least afford, so the vertical tightening is the
       * aggressive half and the horizontal one is not.
       */
      className={`card-lodge flex flex-col gap-2 p-2.5 px-3 ${cardStateClassName}`}
    >
      {/* THE TITLE ROW — T2, and the amenities ride it as a VARIABLE BLOCK.
          A fixed three-icon slot truncates several of the drawn names at the
          280px column, and truncates the WRONG END: those are a numbered
          series whose only distinguishing character is the last one, so a
          fixed slot leaves identical-looking cards. Drawn only when the
          room has them, the block fits every card with ≥31px to spare. The
          board lives in a 280–292px band, so it sits on the cliff rather than
          past it — do not assume a wider column will save it. */}
      <div data-testid="unit-title-row" className="flex min-h-7 items-center gap-1.5">
        {/* Summer's scale, not a parallel one (CLAUDE.md §4): `text-lg` title
            over `text-sm` body over `text-xs` meta, the same three steps
            `BunkCard` uses. This card was built on `text-[13px]` /
            `text-[11px]` / `text-[10px]`, whose LARGEST size was smaller than
            summer's body.

            An `<h3>`, as `BunkCard` titles its bunk, and the tag is doing
            typographic work rather than only semantic: `index.css` gives
            `h1, h2, h3` the display face (Fraunces, `-0.02em`, `ss01`/`ss02`).
            As a `<span>` this title rendered the same 18px in the body sans,
            which is why the boards still read differently once the sizes
            matched. `text-lg` is a utility and outranks the base rule's
            `text-2xl md:text-3xl`, so only the face and tracking carry over.

            A name too long for the row takes a second line and is never cut:
            two rooms of one house can differ in their last letter alone.
            `min-w-0` lets it wrap at all, because a flex child's default
            `min-width: auto` refuses to shrink and the icons compete for the
            row. `text-balance` keeps that letter beside a word. */}
        <h3 className={`min-w-0 text-lg leading-6 text-balance wrap-break-word ${titleClassName}`}>
          {unit.name}
        </h3>
        {/* The seven marks' own presence rules are computed above, beside
            `visibleAmenityMarks`/`overflowAmenityMarks` — see that block's
            comments for what each one means and why. This is only the
            RENDER: at most 3, in the row's own order, and — only when the
            cap actually dropped something — the last one shown becomes the
            hover/focus trigger for the icon-only popover carrying every mark
            the unit has (kindred#2327 follow-up).

            No "+N" chip joins this row, ever — see the doc above
            `presentAmenityMarks`. */}
        {visibleAmenityMarks.map((mark, index) => {
          const { Icon, ariaLabel } = AMENITY_MARK_META[mark.key]
          const isTrailingTrigger =
            overflowAmenityMarks.length > 0 && index === visibleAmenityMarks.length - 1
          // The common case (≤3 marks total, every card before this cap
          // existed) renders EXACTLY as before: the icon is the flex item
          // directly, `flex-shrink-0` and all — no wrapper span, so nothing
          // about the row's layout changes for a card the cap never touches.
          if (!isTrailingTrigger) {
            return (
              <Icon
                key={mark.key}
                data-testid={`amenity-${mark.key}`}
                aria-label={ariaLabel}
                className="text-muted-foreground h-3.5 w-3.5 flex-shrink-0"
              />
            )
          }
          return (
            <Tooltip
              key={mark.key}
              data-testid="unit-amenity-cap-trigger"
              content={<AmenityCapPopover marks={presentAmenityMarks} />}
            >
              {/* The GSAP transform TARGET, per `shareEmphasis.ts`'s own
                  rule: a WRAPPER, never the glyph itself — scaling the icon
                  directly would skew it relative to its siblings the moment
                  `ui/Tooltip`'s own button grows the transparent 24px hit
                  target around it. `rounded-full` matches `MarkRun.tsx`'s
                  `VEHICLE` for the same reason: the halo is a box-shadow,
                  which follows border-radius. */}
              <span
                ref={amenityCueRef}
                data-testid="unit-amenity-cap-cue"
                /* `flex`, NOT `inline-flex`. An inline-level box participates in
                 * the Tooltip <button>'s 24px line box at `vertical-align:
                 * baseline`, so the icon sat on the baseline (top 933) instead of
                 * the button's centre (935) — exactly 2px above its two bare-<svg>
                 * siblings, which are flex items and get `items-center` directly.
                 * A block-level flex box has no baseline participation, so the
                 * button collapses to the icon's 14px and the row centres it.
                 * Measured: all three centres agree afterwards, row height
                 * unchanged at 28px, and HIT_TARGET's `after:h-[max(100%,24px)]`
                 * still gives the 24px hit box. */
                className="flex rounded-full"
              >
                <Icon
                  data-testid={`amenity-${mark.key}`}
                  aria-label={ariaLabel}
                  className="text-muted-foreground h-3.5 w-3.5 flex-shrink-0"
                />
              </span>
            </Tooltip>
          )
        })}
        {/* The tooltip hangs on THIS figure, never on the `<h3>` above it
            (kindred#2177). It is also the smallest trigger on the board, which
            is why `ui/Tooltip` grows a transparent 24px hit target around
            whatever it wraps — a drawn box would collide with the dashed
            border this card already spends on "empty room".

            ⚠️ THE RED FIGURE IS NOW THE WHOLE OVER-CAPACITY MARK. The
            `Over capacity` pill beside it is struck: it stated at chip weight
            exactly what the figure states in colour, on the two cards a
            weekend that qualify. */}
        <Tooltip
          content={cornerTooltip}
          data-testid="unit-occupancy"
          className={`ml-auto text-sm tabular-nums ${
            overCapacity || noRoomForDrag
              ? 'text-destructive font-semibold'
              : 'text-muted-foreground'
          }`}
        >
          {/* An unmeasured room keeps the em dash as its DENOMINATOR. `0/0`
              would be the same lie the em dash exists to refuse.

              A write-in takes it as the NUMERATOR, for the same reason: it
              occupies the room WHOLESALE, with no party size and no partial
              bed arithmetic, so `0/5` beside a full room is a lie and `5/5`
              is a different one. The em dash is this card's existing way of
              refusing to assert a number it does not have. */}
          {cornerFigure}
        </Tooltip>
      </div>
      {bedLine !== '' && (
        // `-mt-2` cancels the card's `gap-2`: the line belongs to the name.
        <p data-testid="unit-beds" className="text-muted-foreground -mt-2 text-xs leading-snug">
          {bedLine}
        </p>
      )}

      {/* THE META ROW, AND IT RENDERS ONLY WHEN IT HAS SOMETHING TO SAY (0a).
          Ruling 12 deleted this row on the premise that T2 and the footer move
          empty it. They empty EIGHT of its ten things; `Inactive` and
          `Reconfirm space` were in neither set and nobody ruled them cut, so
          deleting the row literally would have deleted two marks by accident.

          Conditional rather than rehomed, on the owner's ruling: on today's
          data neither fires — no unit inactive, every unit confirmed — so
          every live card gets ruling 12's outcome including its 12px gap, and
          both marks keep a home for when kindred#2500 makes a new season start
          unconfirmed and flags every unit at once. */}
      {(needsReconfirm || unit.is_active === false) && (
        <div
          data-testid="unit-meta"
          className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-sm"
        >
          {needsReconfirm && (
            <Chip shape="pill" tone="line">
              Reconfirm space
            </Chip>
          )}
          {/* A deactivated room only reaches the board when somebody is still
              in it — hiding it would drop them. Kept for that unlikely case,
              and parked for staff input along with the sharing chips. */}
          {unit.is_active === false && (
            <Chip shape="pill" tone="stone">
              Inactive
            </Chip>
          )}
        </div>
      )}

      {/* A household answered `no_share` and is sharing anyway — the
          consent warning, `docs/reference/weekend-card-vocabulary.md` §1
          (a gitignored "spec §11" until kindred#2072). On 2026 data this
          fires exactly once, and that one case is real. Still PENDING STAFF
          INPUT: it is one of five marks parked for them.

          ⚠️ THE `N families` CHIP THAT USED TO SIT ABOVE IT IS STRUCK. It
          counted what the well below already shows by drawing that many
          cards, and it fired on every shared card — including the ones built
          to be shared. This sentence is the mark that survived that cut,
          because `consentReason` builds a whole statement rather than a
          count. */}
      {consent &&
        (consent.notAsked ? (
          // Adult Reg cards only (OD-52): nobody was asked, so muted, not amber.
          <p className="text-muted-foreground text-sm">{consent.reason}</p>
        ) : (
          <p className="text-sm font-medium text-amber-700 dark:text-amber-400">{consent.reason}</p>
        ))}

      {/*
        The occupant well — ONE element across both branches. Two wells drift;
        this one cannot.

        `flex-1` STAYS, and it is what makes dropping the grid's `items-start`
        survivable. A grid row is already as tall as its tallest card, so
        stretching the cards reclaims no space at all — it moves the whitespace
        from outside the card border to inside it. Without a well that absorbs
        the extra height, stretch just yields 28 blown-up empty cards with
        their contents pinned to the top edge, which is worse than the
        raggedness it fixes.

        ⚠️ `min-h-[100px]` IS STRUCK (B·2), and it is a DIFFERENT decision from
        `flex-1` above — read that before restoring it. It was summer's, and it
        earned its place by lifting an empty card off its 139px floor toward
        the 188px occupied median so rows started closer together. What paid
        for it was the empty-state sentence sitting in the middle of that
        space; with `Drop families here` struck there is nothing in an empty
        well to give height TO, and most live cards are empty. Measured with
        B·1 and found perfectly additive: about −15% of column height together.
      */}
      <div data-testid="occupant-well" className="flex flex-1 flex-col gap-2">
        {/* A write-in, drawn where the board draws occupancy (kindred#2078).
            FIRST and unconditionally, never in an either/or with the parties
            below. That was defensive when it was written — #2090 ruled the two
            mutually exclusive, so a card carrying both was only reachable
            through a legacy row — and kindred#2432 makes it the ROUTINE state:
            a paper registration recorded as a write-in, sharing the cabin with
            a placed CampMinder family.

            ⚠️ THIS IS #2091'S VISUAL PRECEDENT, deliberately and by default.
            "Mark a space that holds two families the way the master housing
            sheet does" is unbuilt, so whatever a shared well looks like here is
            what it will look like there. The chosen form is the most
            conservative one available: ONE well, the occupants stacked in the
            order they already stack, NO divider, NO new chip, NO new colour —
            the existing `WriteInCard` and `FamilyCard` frames unchanged. A
            shared space is not a new KIND of card; it is a card with two
            occupants in it. If #2091 later wants a shared-space treatment it
            should EXTEND this rather than contradict it. */}
        {writeIns.map((entry) => (
          <WriteInCard
            // ⚠️ `entry.key`, NOT `entry.source.unitId`, and the difference
            // only ever shows on a unit holding two write-ins. Two covers
            // naming one unit were two siblings sharing a key, which React
            // treats as a reconciliation error rather than a warning: the
            // second card's DOM gets reused for the first across re-renders.
            // `entry.key` IS `source.unitId` wherever a unit contributes one
            // cover -- see `WriteInEntry.key` -- so nothing moves today.
            key={entry.key}
            occupant={entry.occupant}
            rooms={roomNames([entry.source.unitCode])}
            // BOUND TO THIS ROW, which is the whole point of the per-card X:
            // the strip's single "Clear Write-in" named whichever row the
            // server resolved first, so on a merged building a click removed
            // one, the card re-populated with the next occupant, and the
            // action read as a no-op while it destroyed them one by one.
            //
            // `familyAvailable: null` DELETES, and the occupant and reason are
            // empty because a removal asserts nothing — the same write the
            // strip's clear sent, now pointed at a row the reader can see.
            // `partySize: null` alongside them is harmless rather than
            // meaningful: a delete never reaches `set_availability`'s
            // party-size upsert (`family_available is None` returns before
            // it), so this value is never read.
            //
            // ★ THE ROW IS ADDRESSED BY `(unit, occupant_name)` — kindred#2583's
            // OQ-1, RULED 2026-08-29 (owner: *"lets go with the identity of
            // unit and occupant"*). Design A, publishing the row's record id
            // for the client to round-trip, was declined twice; a variant
            // CALCULATING a stable id from the name first entered was declined
            // with it, because an id derived from a name inherits that name's
            // collision surface permanently and then degrades. This comment
            // used to say the question was open, and both controls beneath it
            // reached whichever row the server resolved first.
            //
            // ⚠️ THE × NO LONGER SENDS THE CLEAR VERB. `familyAvailable: null`
            // means CLEAR THIS UNIT ENTIRELY — the staff↔family role row AND
            // every occupancy row on the unit. Identical to "remove this
            // occupant" while a cabin can hold one write-in, which is how it
            // survived this long; the moment step 8 narrows the unique index,
            // one click on one occupant's card takes the co-occupant with it.
            // `onRemoveWriteIn` sends `DELETE /api/lodging/write-ins`, which
            // names its row and leaves the role row alone.
            //
            // AN OCCUPANT NOBODY NAMED KEEPS THE CLEAR VERB, and that is a
            // BOOKED COST of Design B rather than an oversight: a blank name
            // addresses no row, so there is no row-addressed delete for it and
            // `WriteInDeleteRequest` refuses one. Zero such rows exist in the
            // 2026 data — the staff write path has refused a blank occupant
            // since kindred#2598, so only an ingest or a fixture can make one
            // — and the pencil can NAME it (`previousOccupantName: ''` is a
            // real address), after which it has a row-addressed delete like
            // any other.
            {...(canSetAvailability && onSetAvailability !== undefined
              ? {
                  onRemove:
                    entry.occupant.name !== '' && onRemoveWriteIn !== undefined
                      ? () => {
                          onRemoveWriteIn({
                            unitId: entry.source.unitId,
                            unitName: entry.source.unitName,
                            // THE ROW'S OWN NAME, untrimmed — `writeInEntries`
                            // already trimmed what the server sent, and the
                            // server stores and looks up raw, so this is the
                            // string the row is addressed by.
                            occupantName: entry.occupant.name,
                          })
                        }
                      : () => {
                          onSetAvailability({
                            unitId: entry.source.unitId,
                            unitName: entry.source.unitName,
                            familyAvailable: null,
                            occupantName: '',
                            reason: '',
                            partySize: null,
                            previousOccupantName: null,
                          })
                        },
                  // BOUND TO THIS ROW for the same reason `onRemove` is — kindred#2430.
                  // `familyAvailable: false` is the write-in "hold" value, never
                  // `null`: `set_availability` upserts a write-in
                  // (`_upsert_row(what='write-in', ...)`), so this write updates
                  // the existing row rather than creating a second one.
                  //
                  // `partySize: write.partySize` — FORWARDED FROM THE FORM,
                  // kindred#2503's edit form (task 10), not re-derived from
                  // `entry.occupant.partySize` as it was before this field
                  // existed. `WriteInCard`'s pencil now seeds its own People
                  // field from the row's recorded count and sends that value
                  // back unchanged when the field is left alone, which is
                  // what preserves the data-loss guard this comment used to
                  // carry: `party_size` rides in every write-in upsert's
                  // payload regardless of what else the form asked about, so
                  // a save that sent `null` here would silently erase a count
                  // a staff member had already recorded, on every unrelated
                  // note edit. The guard now lives inside `WriteInCard.tsx`
                  // itself — see its `onEdit` prop doc — and this call site's
                  // job is only to forward what the form decided, not to
                  // decide it again.
                  onEdit: (write: {
                    occupantName: string
                    reason: string
                    partySize: number | null
                    // Kept in step with `WriteInCardProps['onEdit']`, which is
                    // where this shape is stated. Annotated here rather than
                    // inferred so the spread below stays readable; the cost is
                    // that a widening there is a type error here, which is the
                    // right direction — kindred#2603 added this field and the
                    // build caught the omission.
                    previousOccupantName: string
                  }) => {
                    onSetAvailability({
                      unitId: entry.source.unitId,
                      unitName: entry.source.unitName,
                      familyAvailable: false,
                      occupantName: write.occupantName,
                      reason: write.reason,
                      partySize: write.partySize,
                      // ★ THE NAME THIS ROW WAS LOADED WITH (kindred#2583
                      // step 4), which is what makes an edit address ONE of a
                      // cabin's occupants. The form seeds its Occupant field
                      // from `entry.occupant` and lets it be edited, so the
                      // name in `write` may not be the name the row is
                      // addressed by any more — and a write carrying only the
                      // new name misses the occupant-keyed finder and CREATES
                      // the moment step 8 narrows the index. One rename, two
                      // rows, the old occupant still in the cabin.
                      //
                      // SENT ON EVERY EDIT, not only when the name changed.
                      // An unchanged name is still a compare-and-swap, and
                      // that is the point: if the row moved under the card the
                      // server answers 409 instead of quietly writing a new
                      // one. Deriving "did it change" here would put the
                      // create back on the commonest path.
                      //
                      // `''` IS A REAL ADDRESS — the row nobody named — and
                      // the one edit its pencil can make is to name it.
                      //
                      // ⚠️ FROM THE FORM, NOT FROM `entry` (kindred#2603). This
                      // closure sees the CURRENT render; the form saw the one
                      // it was opened on. A roster refetch carrying somebody
                      // else's rename lands while the pencil is open — the card
                      // does not remount, so the draft survives — and reading
                      // `entry.occupant.name` here then swapped on the NEW name,
                      // resolved their row and overwrote their rename. That is
                      // the silent double-write the swap exists to refuse,
                      // reached through the swap itself.
                      previousOccupantName: write.previousOccupantName,
                    })
                  },
                }
              : {})}
            isSaving={savingAvailability}
            // kindred#2759 follow-up: a Jotform-linked write-in draws the
            // adult card's mark and opens its own panel -- on an adult
            // weekend only, never inferred from the payload alone.
            bunkingRequest={isAdult ? entry.bunkingRequest : undefined}
            onOpen={
              isAdult && entry.bunkingRequest !== undefined && onOpenWriteIn !== undefined
                ? () => {
                    onOpenWriteIn(entry)
                  }
                : undefined
            }
          />
        ))}
        {/* ⚠️ THE EMPTY-STATE SENTENCE IS STRUCK, AND ITS ABSENCE IS THE
            RULING (vocabulary §3).

            It read `Drop families here` while placement was live and `Empty`
            otherwise — summer's wording in family vocabulary, centred with
            `m-auto` because these cards stretch across a 139–357px range, and
            it stood down for a write-in because "Drop families here" under a
            named occupant describes the wrong space.

            With most live cards empty it was the most-repeated sentence on the
            board, and the dashed border plus an empty well already say it.

            ⚠️ `lodging-board-vs-summer.md` §3 argued FOR this text — that
            paragraph is superseded, and has been edited rather than left
            standing.

            It took `min-h-[100px]` with it: the min-height's whole job was to
            give this sentence room to sit in. */}
        {parties.map((party) => (
          <FamilyCard
            key={partyKey(party)}
            party={party}
            unit={unit}
            sharedSlot={overlappingKeys.has(partyKey(party))}
            rooms={roomNames(occupiedCodes(party))}
            isDraggable={canPlace}
            sessionType={sessionType}
            noteSlots={partyNoteSlots?.(party)}
            onOpen={onOpenParty}
          />
        ))}
      </div>

      {/* THE FOOTER ROW — the controls, moved out of the meta row.
          Assign, Merge and Split answer "what do I do with this space", where
          every mark above answers "what IS this space". Mixing the two in one
          wrapping row is what made the meta row a general-purpose strip in the
          first place, and it is why a card could grow a control and a badge
          that said the same thing. Below the well, so the card reads
          title → state → occupants → actions.

          ABSENT ENTIRELY when nothing is offered, rather than an empty row
          spending a gap on nothing — the same rule the meta row now follows. A
          read-only board draws neither. */}
      {(canPickFamily || canSwap || showMergeHandle || showSplitControl) && (
        <div
          data-testid="unit-footer"
          className={`text-muted-foreground flex flex-wrap items-center text-sm ${
            canPickFamily && canSwap && showMergeHandle && showSplitControl
              ? FOUR_BUTTONS
              : 'gap-1.5'
          }`}
        >
          {/* kindred#2080 — the space's own placement path, for the staff
              member who has the cabin on screen and not the family.

              ⚠️ A PILL THAT OPENS A MODAL SINCE AS2 (owner, 2026-08-19), which
              SUPERSEDES the 2026-08-09 ruling this control was built on — "not
              a popover and not a second surface", option A, literally Hold's
              shape. The supersession is scoped to this one control, and the
              width is what buys it: a candidate row carries party size against
              the beds left, the need glyphs coloured against this room, last
              year's cabin and a fit verdict, none of which fits in a 244px
              card. It also collapses a mounted combobox per card to one.

              NAMED FOR THE CABIN, as the combobox was: a boardful of controls all called
              "Assign" is unusable, and the visible word is the only thing that
              fits on the pill. AND NAMED FOR WHAT THIS CARD CAN ACTUALLY DO —
              on the CampMinder mirror there is no scenario, so nothing can be
              PLACED and the modal opens as a write-in box only. */}
          {canPickFamily && (
            <button
              type="button"
              aria-label={
                canOfferPlacement
                  ? `Assign to ${unit.name}`
                  : `Write in an occupant for ${unit.name}`
              }
              disabled={savingAvailability}
              onClick={() => {
                setAssignOpen(true)
              }}
              className={KIT_ROW_BTN}
            >
              <Plus className="h-3 w-3" />
              {/* kindred#2804. This word used to be hardcoded "Assign" even
                  though the `aria-label` two lines up already forked on
                  `canOfferPlacement` — so the CampMinder mirror announced
                  itself correctly to a screen reader while showing every
                  sighted user "Assign" for a control that cannot place
                  anyone. Same condition as the label, because they answer the
                  same question. */}
              {canOfferPlacement ? 'Assign' : 'Write in'}
            </button>
          )}
          {canSwap && (
            <button
              type="button"
              aria-label={`Swap ${unit.name} with another space`}
              onClick={() => {
                onSwap(unit)
              }}
              className={KIT_ROW_BTN}
            >
              <ArrowLeftRight className="h-3 w-3" />
              Swap
            </button>
          )}
          {/* Merging is promotion to the parent: dragging this handle onto a
              sibling's card writes `combined: true` on the shared parent.
              Absent entirely on a parentless room — there is nothing to
              promote it to — rather than merely disabled. */}
          {showMergeHandle && (
            <button
              type="button"
              ref={setMergeDragRef}
              data-testid={`merge-handle-${unit.code}`}
              aria-label={`Merge ${unit.name} into its building`}
              disabled={savingMerge}
              {...mergeAttributes}
              {...mergeListeners}
              // AFTER the listener spread, so dnd-kit cannot overwrite it. The
              // two do not race: MouseSensor activates at 10px, and a plain
              // click never travels that far — the same reason the card itself
              // stays clickable while being draggable.
              onClick={() => {
                onMerge?.(unit)
              }}
              className={`${KIT_ROW_BTN} cursor-grab! active:cursor-grabbing!`}
            >
              <Merge className="h-3 w-3" />
              Merge
            </button>
          )}
          {showSplitControl && (
            <button
              type="button"
              disabled={savingMerge}
              aria-label={`Split ${unit.name} into its rooms`}
              onClick={() => {
                // Not `onSplit?.` — `showSplitControl` above already requires
                // it, and TypeScript narrows through that `const`.
                onSplit(unit)
              }}
              className={KIT_ROW_BTN}
            >
              <Split className="h-3 w-3" />
              Split
            </button>
          )}
        </div>
      )}

      {/* MOUNTED ONLY WHILE OPEN. `ui/Modal` portals to `document.body`, so
          nothing here sits inside the card's own stacking context or its
          `overflow-hidden` grid — and, more to the point, the whole
          annotate-and-sort over the unplaced queue happens for one card
          rather than for all of them. */}
      {assignOpen && (
        <AssignFamilyModal
          isOpen={assignOpen}
          onClose={() => {
            setAssignOpen(false)
          }}
          unit={unit}
          // EMPTY where placement is refused, which is how the modal knows it
          // is a write-in box rather than both. Passing the queue anyway would
          // offer rows that `resolvePickerPlacement` refuses.
          parties={canOfferPlacement ? unplacedParties : []}
          // kindred#2804. `parties={[]}` above cannot say WHY on its own — a
          // scenario that has placed everyone and the CampMinder mirror, which
          // has no scenario at all, both hand the modal an empty array. This
          // is the second flag: FALSE on the mirror, so the modal never claims
          // "Everyone has a cabin" about a queue there is no scenario to hold.
          canPlace={canOfferPlacement}
          units={units}
          // The card's own numerator, passed rather than re-derived: the modal
          // states beds FREE against it, and two computations of one figure is
          // how the header and the card start disagreeing.
          occupants={occupants}
          // The same figure the card withholds its own over-capacity claim on
          // — see the modal's `spanWidth` doc. Passed rather than re-derived,
          // so the two surfaces cannot answer "is this over capacity" two
          // different ways.
          spanWidth={spanWidth}
          // The weekend's type (kindred#2765), so the header and the candidate
          // rows grade an adult weekend by the same rule this card does.
          sessionType={sessionType}
          maleOnly={maleOnly}
          jotformFilings={isAdult ? jotformFilings : undefined}
          isSaving={savingAvailability}
          onSelect={(party) => {
            onPlaceParty?.(unit, party)
          }}
          {...(canOfferWriteIn
            ? {
                // The write the strip's "Write in" action used to send.
                // `familyAvailable: false` IS the write-in (kindred#2382 moved
                // the row out of `lodging_availability`, and the write shape
                // stayed).
                //
                // ★ THE NOTE IS CARRIED NOW. The inline box sent `reason: ''`
                // with a comment saying that path did not collect one, so a
                // staff member wanting to record WHY had to write the occupant
                // in and then edit it from the pencil on its own card. The
                // modal has room for the field, so the first write carries it.
                //
                // `partySize` rides straight through (kindred#2503) — `null`
                // is the modal's own common case, not a gap this call site
                // has to fill in.
                onWriteIn: (write: {
                  occupantName: string
                  note: string
                  partySize: number | null
                  jotformSubmissionId?: string
                }) => {
                  onSetAvailability({
                    unitId: unit.unit_id,
                    unitName: unit.name,
                    familyAvailable: false,
                    occupantName: write.occupantName,
                    reason: write.note,
                    partySize: write.partySize,
                    // THIS WRITE RENAMES NOBODY (kindred#2583 step 4). A
                    // create is addressed by the name it carries, exactly as
                    // it was: a name the cabin already holds edits that row,
                    // and any other name creates beside it. Stated rather than
                    // left off, so a producer that forgets the field is a type
                    // error rather than a silent fall-through to the create
                    // path the pencil must never take.
                    previousOccupantName: null,
                    // kindred#2759 follow-up: made FROM a Jotform filing.
                    ...(write.jotformSubmissionId !== undefined
                      ? { jotformSubmissionId: write.jotformSubmissionId }
                      : {}),
                  })
                },
              }
            : {})}
        />
      )}
    </div>
  )
})

/**
 * The dnd-kit subscription, and nothing else.
 *
 * `useDroppable`/`useDraggable` subscribe to dnd-kit's InternalContext, whose
 * identity changes on every `over` transition — dnd-kit publishes through
 * React context, which has no selective subscription, so every subscriber
 * re-renders on every flip. With the hooks inside the card body that meant
 * every card body re-rendered each time the pointer crossed a cabin
 * boundary (measured: 47% of a drag's wall-clock spent in long tasks).
 * Here the hooks live in a shell whose whole job is to read them; the body
 * is `memo`'d, and on an `over` flip exactly TWO bodies re-render — the card
 * gaining the ring and the card losing it. The shell still re-runs on every
 * flip (the context subscription is the shell), which is the cheap part:
 * a props spread and a memo bail.
 *
 * `FamilyCard` wears the same split, and the memo only holds while every
 * prop is identity-stable — `useUnitMerge` learned that the hard way (see
 * its `mutateAsync` dep), and the sensor options are module constants in
 * `LodgingBoard` for the same reason.
 */
export function LodgingUnitCard(props: LodgingUnitCardProps) {
  const { slot, canPlace = false, canMerge = false, mergeSourceUnit = null } = props
  const unit = slot.unit
  const isValidTarget = isValidMergeTarget(mergeSourceUnit, unit)
  const mergeDragActive = mergeSourceUnit !== null

  const {
    attributes: mergeAttributes,
    listeners: mergeListeners,
    setNodeRef: setMergeDragRef,
  } = useDraggable({ id: mergeDragId(unit.code), disabled: !canMerge })

  // A SEPARATE droppable from the party target below, registered on the same
  // card: `resolveMergeDrop` requires BOTH ids to carry the `merge:` prefix,
  // so a party dropped here must land on `unitDroppableId`, never this one.
  // Disabled whenever this card is not a legal target for whatever is
  // currently being dragged — which is also "always" when no card drag is in
  // flight, since `isValidMergeTarget` refuses a `null` source.

  const { setNodeRef: setMergeDropRef, isOver: isMergeOver } = useDroppable({
    id: mergeDragId(unit.code),
    disabled: !isValidTarget,
  })

  // Every room accepts a drop while placement is live, including a full or
  // unsuitable one. The fit check is advisory by design: a misfit is surfaced
  // on the board's hatch channel (#1912), never refused at the door, so
  // refusing here would turn an advisory signal into a hard block. This once
  // read "every cabin is unconfirmed until staff walk the property" — no longer
  // true, every unit was confirmed in the production snapshot of 2026-08-06 — but
  // the rule never depended on it.
  //
  // Disabled for every card while a MERGE drag is in flight: without this, a
  // card being dragged onto a sibling would sit over two overlapping,
  // simultaneously-enabled droppables — this one and the merge droppable
  // above — and which one dnd-kit resolves `over` to would be a tie decided
  // by hook registration order, not by which gesture is actually in flight.
  //
  // NOT disabled on a WRITTEN-INTO unit any more — kindred#2432, owner ruling
  // 2026-08-18: *"we should be able to add families to any write in space, or
  // add a write in to a family space — regardless of which came first."* This
  // read `|| held` until then, the AFFORDANCE half of #2090's refusal, whose
  // enforcing half lived in `resolveDrop`. Both went in the same change, and
  // they have to: leaving this one would keep the card from ever reporting
  // `isOver`, so a drop the resolver now accepts could never be aimed at it.
  //
  const { setNodeRef: setUnitDropRef, isOver: isUnitOver } = useDroppable({
    id: unitDroppableId(unit.code),
    disabled: !canPlace || mergeDragActive,
  })

  const setCardRef = useCallback(
    (node: HTMLDivElement | null) => {
      setUnitDropRef(node)
      setMergeDropRef(node)
    },
    [setUnitDropRef, setMergeDropRef]
  )

  return (
    <LodgingUnitCardInner
      {...props}
      mergeAttributes={mergeAttributes}
      mergeListeners={mergeListeners}
      setMergeDragRef={setMergeDragRef}
      isMergeOver={isMergeOver}
      isUnitOver={isUnitOver}
      setCardRef={setCardRef}
      mergeDragActive={mergeDragActive}
      isValidTarget={isValidTarget}
    />
  )
}
