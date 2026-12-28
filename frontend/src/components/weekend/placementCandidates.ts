/**
 * Which family to put in THIS space — the list behind the unit card's
 * typeahead (kindred#2080).
 *
 * ## It annotates and orders. It never hides.
 *
 * Owner ruling 2026-08-07, restated 2026-08-09, and it is the opposite of what
 * a "filtered picker" instinct suggests. The reason is arithmetic rather than
 * taste: of the production 2026 units, only a minority answer the bathroom
 * need and about as many have no power at all, while many registrations ask
 * for a bathroom in the unit and many ask for power. A list filtered to "what
 * fits" would be empty most of the time, which would make this new path WEAKER
 * than the drag it exists to shorten — staff would go back to dragging.
 *
 * ⚠️ THE SUPPLY FIGURE MOVED TWICE ON 2026-08-20 AND IS EASY TO QUOTE STALE.
 * It was tiny while the need was graded on exclusivity; kindred#2501 moved the
 * axis to presence and kindred#2502's `_resolve_bathroom` then gave about half
 * the containers the bathroom their rooms record. The ruling survives the
 * improvement — a minority still empties a filtered list — but the old number
 * understates the supply several times over. The power reading is
 * `power_coverage: 'none'`, which is what `needGlyphs` grades; more rows carry
 * a raw `has_power = 0`, and that is the container trap, not the supply.
 *
 * So `placementCandidates` returns exactly as many rows as it is given, always.
 * The fit verdict is an ANNOTATION and a SORT KEY, never a gate. The refusals
 * that do exist are the drag path's own, in `resolveDrop`, and they are
 * refusals of writes that cannot succeed rather than fit judgements.
 *
 * This is a DELIBERATE DIVERGENCE from summer (CLAUDE.md §4). Summer's
 * `BunkSwapModal` is the same interaction — a picker started from a bunk — and
 * it DOES hide, via `utils/bunkSwap.ts`'s `isEligibleSwapTarget`. Two things
 * make that right there and wrong here: summer's filter removes a handful of
 * ineligible bunks from a long list where this one would remove nearly
 * everything, and summer's gender rule is a HARD constraint where amenity fit
 * on this board is explicitly advisory (`dragPlacement.ts`: "It never
 * validates fit").
 *
 * ## Why this is not `partyAttention`
 *
 * `partyAttention` answers "does this party's CURRENT cabin fit?" and returns
 * `{ level: 'unplaced' }` before it ever reads its unit argument — so every
 * row in this list, all of them unplaced by definition, would annotate
 * identically no matter which unit was passed. Its `needs_private_bathroom`
 * check reads `party.effective_bathroom`, the server's verdict on the
 * placement the party already has, which is exactly the wrong question for a
 * CANDIDATE. This asks the other question, off the candidate unit's own
 * fields.
 *
 * ## Why this is not `needsFit` — and what they now share
 *
 * `needsFit` (kindred#1912) answers the same shape of question for the card's
 * drag-time hatch. Since kindred#2072 both read ONE grading, `needGlyphs.ts`,
 * so a (need, party, cabin) triple can no longer get two answers. What still
 * differs is SCOPE, and each scope is written down where it lives: the hatch
 * grades three needs (bathroom would hatch most cards on any pick-up — nearly
 * all before #2501 and #2502 moved the axis and resolved the containers),
 * this grades all four plus capacity.
 *
 * ⚠️ AND ONE READING, which is this module's own contribution to that
 * consolidation. A candidate has NO PLACEMENT, so its bathroom must be graded
 * against the cabin under consideration and never against
 * `party.effective_bathroom` — the server's verdict on a placement it does not
 * have, which would annotate every unplaced party identically on every cabin.
 * That is `needGlyphs`' `prospective` reading, and this module is why it
 * exists. `partyAttention`, by contrast, asks the PLACED question and returns
 * `{ level: 'unplaced' }` before it ever reads its unit argument, which is
 * what makes it the wrong function for this list.
 *
 * ## The notes shrank on purpose
 *
 * They used to name each unmet need. The rows draw the need GLYPHS now, and
 * N2 makes the glyph the mark — a sentence beside a red bathroom glyph saying
 * the bathroom is missing states one fact twice, the same reason
 * `No private bathroom` was struck from the family card. `notes` is therefore
 * what no glyph can say, which today is capacity alone.
 */
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { unplacedFilterGroup, type UnplacedFilterKey } from './unplacedFilters'
import { partyIdentityLabel } from './householdIdentity'
import { resolveNeedGlyphs } from './needGlyphs'
import { occupancyClaim } from './adultCapacity'
import { worseOf, type NeedsFit } from './needsFit'
import { effectiveSleeps, partySpots } from './rosterAttention'
import { coveringWriteIns, writeInDemand } from './writeIn'

/** The picker's verdict for one party against one space. `needsFit`'s vocabulary. */
export type CandidateFitLevel = NeedsFit

export interface PlacementCandidate {
  party: RosterPartyRow
  fit: CandidateFitLevel
  /**
   * What is wrong, in staff words, worst dimension first. EMPTY for a party
   * that fits — there is nothing to say, and a row reading "fine" on every
   * card says nothing at all.
   *
   * Never medical narrative, and never a tracker id: these strings are
   * printed to staff.
   */
  notes: string[]
}

/** One row's worth of verdict. `null` notes mean "nothing to say". */
interface DimensionVerdict {
  fit: CandidateFitLevel
  note: string | null
}

/**
 * Will they all sleep here?
 *
 * ANNOTATED, NEVER REFUSED — the owner was explicit: drag permits an
 * over-capacity placement today, so the picker must too. Beds, not people:
 * `partySpots` is the roster's own reading, which already drops blank and
 * placeholder adult slots and discounts a child under 18 months.
 *
 * `effectiveSleeps` rather than `unit.sleeps`, so a combined house is judged
 * by its whole-house total (its own delta plus its rooms) rather than by
 * whatever the container row happens to carry. An unmeasured space says
 * nothing: `null` is "nobody has counted", not "sleeps nobody".
 *
 * ⚠️ THE ONLY DIMENSION LEFT THAT WRITES A NOTE, and that is the rule rather
 * than an accident of what survived. The four ruled NEEDS draw a glyph on
 * every candidate row (kindred#2072), and N2 makes the glyph itself the mark
 * — a note beside a red bathroom glyph saying the bathroom is missing states
 * one fact twice, which is exactly why `No private bathroom` was struck from
 * the family card. Capacity has no glyph, so it keeps its sentence.
 *
 * ⚠️ IT GRADES THE BEDS LEFT, NOT THE ROOM (owner ruling 2026-08-20), AND IT
 * DID NOT USED TO. `beds <= capacity` asked "would this party fit an empty
 * room", while the header above these rows has asked "will they fit in what
 * is LEFT" since the 2026-08-19 ruling — it prints "2 of 4 beds free". The
 * two disagreed in the one direction that misleads: Aspen sleeps 4 and holds
 * 2, so a three-bed household's row printed a bold green `fits`, and the card
 * behind the dialog read 5/4 in red the moment staff clicked it. The 08-19
 * ruling settled what the header COUNTS and never what the row GRADES, which
 * is why this went back to the owner: *"grade against the remainder,
 * otherwise it makes no sense."*
 *
 * The note counts free beds for the same reason — "sleeps 4" is no longer the
 * number being graded against, so printing it beside "needs 3" invited the
 * reader to do the subtraction the row had just refused to do.
 *
 * @param occupied Beds already taken on this card, which a candidate has to
 *   fit AROUND. `0` for an empty room, and the default — a caller with no
 *   occupancy figure must get the reading this had before, not a room graded
 *   as full.
 */
/**
 * The UNIT-ONLY half of `capacityVerdict`, split out so a list of candidates
 * computes it once instead of once per party (kindred#2540 final scan,
 * FINDING 10).
 *
 * `effectiveSleeps` walks a container's leaves and `writeInDemand` reduces the
 * cover list; neither reads the PARTY. `capacityVerdict` ran both from inside
 * `parties.map(...)`, so a modal over ~80 unplaced parties did 80 identical
 * passes — and `candidates` is memoised on the typed filter, so it re-ran on
 * every keystroke in the search box.
 */
export interface UnitCapacityReading {
  readonly capacity: number | null
  readonly consumed: number
  /**
   * Whether `consumed` is a number this modal may PUBLISH.
   *
   * `writeInDemand`'s own `usable`, carried through rather than re-derived —
   * NOT its `known`, which asks the different question of whether a human
   * sized every party. kindred#2543, owner ruling 2026-08-29; the whole
   * argument is at `capacityVerdict` below.
   */
  readonly usable: boolean
}

export function readUnitCapacity(
  unit: LodgingUnitRow,
  units: LodgingUnitRow[],
  isAdult: boolean
): UnitCapacityReading {
  // kindred#2765: on an adult weekend a shared cabin is graded against 8
  // guests and every other unit makes no claim — `occupancyClaim`'s `none`
  // arrives here as a `null` capacity, which grades `fits` with no note.
  const { limit: capacity } = occupancyClaim(unit, effectiveSleeps(unit, units), isAdult)
  // No `capacity === null` early return any more. `writeInDemand` takes a
  // NULLABLE capacity and answers that case itself — `consumed: 0`, and
  // `usable: false` to say the 0 means nothing — so short-circuiting here
  // would be this call site re-deriving the rule the field exists to state
  // once.
  const { consumed, usable } = writeInDemand(capacity, coveringWriteIns(unit), isAdult)
  return { capacity, consumed, usable }
}

function capacityVerdict(
  party: RosterPartyRow,
  reading: UnitCapacityReading,
  occupied: number
): DimensionVerdict {
  const { capacity, consumed, usable } = reading
  // A written-into room has an occupant `occupied` never counts — a write-in
  // is not a party (kindred#2439) — so its beds have to come from
  // `writeInDemand`, the same rule the Assign modal's header states as "N of M
  // beds free", and never from `hasWriteIn`.
  //
  // ⚠️ `usable`, NOT `known` — kindred#2543, owner ruling 2026-08-29: *"sure
  // modal can follow the floor, roll that fix in as well."* This gate read
  // `known` until then, so ONE unsized cover exempted the whole card and every
  // party in the list ranked as fitting a cabin somebody was already sleeping
  // in — while the stats bar published a free-spot count for that same cabin
  // and the board's own drag marks reddened it. Four surfaces, one cabin; this
  // row and the modal header above it were the last two still standing mute.
  //
  // WHY A FLOOR IS PUBLISHABLE WHERE AN ABSENCE IS NOT. An unsized cover is
  // charged the WHOLE capacity of the unit it NAMES, and a party cannot exceed
  // the leaf it sleeps in, so the remainder can only UNDERSTATE what is free:
  // reported free ≤ true free. `known` asks "did a human size every party";
  // `usable` asks "was there a capacity this was subtracted from", and only
  // the second decides whether a number may be printed. The one state that
  // still exempts is an unmeasured CARD, where `consumed` is 0 and means
  // nothing at all — `capacity === null` is exactly that state, and it is
  // spelled beside `usable` only because it is what narrows `capacity` for the
  // arithmetic below.
  //
  // ⚠️ THE TWO VERDICTS ARE NOT EQUALLY SAFE, and the asymmetry is worth
  // stating because a floor makes only one of them free. `fits` off a floor is
  // unfalsifiable — `spots ≤ reported free` implies `spots ≤ true free`, so
  // this row can never green-light a party that will not fit. `unmet` is
  // merely CONSERVATIVE: on a card of 10 with one cover sized 2 and one
  // unsized cover on a measured 3-bed room, 5 is reported and a six-person
  // family is refused even though 7 may really be free. The owner accepted
  // that undercount by name — *"if that slightly undercounts 'real'
  // availability, staff will know that when looking over the shared cabins"* —
  // and it costs an ANNOTATION, never a placement: `placementCandidates`
  // returns every party it was given, however badly it fits (owner ruling
  // 2026-08-07).
  //
  // Once every cover carries a recorded `party_size` (or an ancestor's
  // whole-card claim), `consumed` folds into `occupied` exactly as a placed
  // party's own beds already do. This is that same fold, extended to the floor
  // an unsized cover leaves.
  if (capacity === null || !usable) return { fit: 'fits', note: null }
  const spots = partySpots(party)
  // `Math.max(0, …)` for the same reason the header does it: a room already
  // over its capacity has nothing left, never a negative number of spots.
  const free = Math.max(0, capacity - occupied - consumed)
  if (spots <= free) return { fit: 'fits', note: null }
  return {
    fit: 'unmet',
    note: `Over capacity · needs ${String(spots)}, ${String(free)} free`,
  }
}

/**
 * How well one party fits one candidate space.
 *
 * `needs_accommodation` and `accommodation_is_mandatory` are deliberately
 * absent, for the reason `rosterAttention`'s own scope gives: they name no
 * specific amenity, so no field on any cabin settles them and an annotation
 * here could only restate the flag.
 *
 * ⚠️ THIS PARAGRAPH USED TO END "and there is no step-free dimension to add —
 * `is_accessible` exists on the UNIT with nothing on the party side asking for
 * it." That was true when written and became FALSE for one release:
 * kindred#2438 added `needs_step_free` on the party, and this function graded
 * it — the body several lines below calls `resolveNeedGlyphs`, whose closed
 * set carries it.
 *
 * ⚠️ AND NOW FALSE AGAIN, BY A DIFFERENT RULING (2026-08-31, kindred#2639).
 * `resolveNeedGlyphs` still RETURNS a step-free glyph — `AssignFamilyModal`
 * calls it separately to DRAW the glyph on each row, and that is unaffected —
 * but this function's own fold no longer counts it, per the owner: *"we
 * should not hatch on accessibility since its not an explicit requestion we
 * ask people, its parsed out of other accomm."* `needs_step_free` is parsed
 * out of free text, not asked, so grading it here would let a hint claim a
 * met (or unmet) requirement it never was. See `resolveDragFit`'s rule 4 for
 * the full argument — this is that same exclusion on the Assign-modal's
 * DIFFERENT code path, and the two must agree.
 *
 * @param units The whole registry, needed only to total a combined house's
 *   capacity. `[]` is correct for every leaf.
 * @param occupied Beds already taken on this card — see `capacityVerdict`.
 */
export function candidateFit(
  party: RosterPartyRow,
  unit: LodgingUnitRow,
  units: LodgingUnitRow[] = [],
  occupied = 0,
  // OPTIONAL, and defaulted so every existing caller is unchanged: this is the
  // unit-only reading `placementCandidates` computes ONCE for a whole list
  // (kindred#2540 final scan, FINDING 10). Passing it is a pure optimisation —
  // `readUnitCapacity(unit, units)` is exactly what the default does.
  // A family weekend's reading when none is passed; `placementCandidates` — the
  // path the Assign modal takes — always passes its own.
  reading: UnitCapacityReading = readUnitCapacity(unit, units, false)
): PlacementCandidate {
  // ONE grading, in `needGlyphs.ts`, read in its PROSPECTIVE sense — see that
  // module's `NeedReading`. All four ruled needs are RESOLVED here, but only
  // bathroom/power/fridge are FOLDED into `fit` below — step-free is excluded
  // from the fold (kindred#2639, see the module doc above), not from the
  // resolve, so `AssignFamilyModal`'s separate glyph-drawing call still shows
  // it.
  const glyphs = resolveNeedGlyphs(party, unit, 'prospective')
  const capacity = capacityVerdict(party, reading, occupied)

  let fit: CandidateFitLevel = capacity.fit
  for (const glyph of glyphs) {
    // Step-free is a PARSED HINT (kindred#2639): it must make neither claim,
    // so it is skipped here exactly as `resolveDragFit`'s rule 4 skips it —
    // the two surfaces grade the same pairing and must not diverge on it.
    if (glyph.key === 'step_free') continue
    fit = worseOf(glyph.verdict, fit)
  }
  return { party, fit, notes: capacity.note === null ? [] : [capacity.note] }
}

/** Best first — the reverse of `needsFit`'s worst-first `FIT_ORDER`. */
const DISPLAY_ORDER: readonly CandidateFitLevel[] = ['fits', 'partial', 'unmet']

/**
 * Every party, annotated and ordered by fit. NOTHING IS OMITTED — see the
 * module doc for why that is a ruling rather than an oversight.
 *
 * Ties break on `sort_name` then the identity label, the same key
 * `FloatingUnplacedBadge` sorts its queue by, so the two lists of the same
 * parties do not disagree about their order.
 */
export function placementCandidates(
  parties: RosterPartyRow[],
  unit: LodgingUnitRow,
  units: LodgingUnitRow[] = [],
  occupied = 0,
  // kindred#2765. Defaulted to a family weekend so the grading every existing
  // caller relies on is unchanged; the Assign modal passes its own.
  isAdult = false
): PlacementCandidate[] {
  // ONCE for the whole list, not once per party — see `readUnitCapacity`.
  const reading = readUnitCapacity(unit, units, isAdult)
  return parties
    .map((party) => candidateFit(party, unit, units, occupied, reading))
    .sort((a, b) => {
      const byFit = DISPLAY_ORDER.indexOf(a.fit) - DISPLAY_ORDER.indexOf(b.fit)
      if (byFit !== 0) return byFit
      const bySort = (a.party.sort_name ?? '').localeCompare(b.party.sort_name ?? '')
      if (bySort !== 0) return bySort
      return partyIdentityLabel(a.party).localeCompare(partyIdentityLabel(b.party))
    })
}

/**
 * Split an already-ordered candidate list into a pinned band and the rest —
 * the Assign modal's half of kindred#2480 (owner pick "B", 2026-08-24).
 *
 * ## This is the "never hide" ruling holding, not bending
 *
 * The module doc above rules that a fit-filtered list would be empty most of
 * the time, so this list never removes anyone. A GROUP pin is a different
 * axis and removes nobody either: both halves come back, and the caller
 * renders them one after the other. The arithmetic that makes hiding wrong
 * here makes pinning right — on a weekend where a few parties ask for a
 * bathroom, hiding would leave only those rows while pinning surfaces them and
 * keeps the rest.
 *
 * ## Why the fit order survives inside each band
 *
 * The input is already sorted by fit then name, and a stable partition keeps
 * that order in both halves. So an over-capacity family never floats above one
 * that fits merely because it asked for a bathroom — the band groups, it does
 * not promote. Fit remains the primary signal; the group is a lens over it.
 *
 * A `null` group is the no-pick case and puts everyone in `rest`, which is
 * exactly today's list.
 */
export function partitionByGroup(
  candidates: PlacementCandidate[],
  group: UnplacedFilterKey | null
): { pinned: PlacementCandidate[]; rest: PlacementCandidate[] } {
  if (!group) return { pinned: [], rest: candidates }
  const { matches } = unplacedFilterGroup(group)
  const pinned: PlacementCandidate[] = []
  const rest: PlacementCandidate[] = []
  for (const candidate of candidates) {
    if (matches(candidate.party)) pinned.push(candidate)
    else rest.push(candidate)
  }
  return { pinned, rest }
}
