import type { LodgingUnitRow } from '../../types/lodging'
import { guestsAndBeds, occupancyClaim } from './adultCapacity'
import { effectiveSleeps } from './rosterAttention'
import { coveringWriteIns, writeInDemand } from './writeIn'

/**
 * ⚠️ BEDS **FREE**, WHICH IS NOT THE CARD'S FIGURE. Owner ruling 2026-08-19,
 * verbatim:
 *
 *   "The modal states beds FREE because that is the question being asked at
 *    the point of placement — will this party fit in what is left. The card's
 *    N/M is unchanged and over-capacity still means placed exceeds capacity
 *    everywhere on the board."
 *
 * Two framings of one arithmetic, and neither is redefined. Do not "make this
 * consistent" with the card by printing `2/4` here — the card answers "how
 * full is this room", this answers "will they fit".
 *
 * `effectiveSleeps` rather than `unit.sleeps`, so a combined house is judged
 * by its whole-house total (its own delta plus its rooms). `null` is "nobody
 * has counted", never "sleeps nobody", and says so rather than printing a
 * number it does not have — the same refusal the card's em dash makes.
 *
 * ⚠️ THE DENOMINATOR DISAGREEMENT BELOW IS HISTORY, NOT A LIVE WARNING
 * (kindred#2540 fix-round CHEAP 14). It used to say the unit card read the
 * RAW `unit.sleeps` while this header read `effectiveSleeps`, and forbade
 * "resolving" that by touching this file — a real, deliberate one-release
 * divergence at the time (owner ruling 2026-08-20, option A). #2508 shipped
 * the card's own move to `effectiveSleeps` (`LodgingUnitCard.tsx`, its own
 * "denominator of total possible sleeps" comment), so the two surfaces have
 * shared a denominator source since before this PR. The paragraph is kept
 * for the historical record and because the FRAMING difference above —
 * beds free here, `N/M` on the card — is still current and still deliberate;
 * only the denominator-SOURCE disagreement it used to also describe is gone.
 * Raised by CodeRabbit on PR #2506.
 */
export function capacitySentence(
  unit: LodgingUnitRow,
  units: LodgingUnitRow[],
  occupants: number,
  spanWidth: number,
  isAdult: boolean,
  /**
   * kindred#2858: the unit's bed TYPES in words, which stand where the bed
   * count did and follow a shared cabin's guest places. '' keeps the count.
   */
  beds = ''
): string {
  const capacity = effectiveSleeps(unit, units)
  const withBeds = (figure: string) => (beds === '' ? figure : `${figure} · ${beds}`)
  // kindred#2765 — an adult weekend states guests, not beds. A shared cabin
  // counts guests against 8 (a write-in is its size, or ONE unsized) and says
  // "over" past it; every other unit makes no claim and states guests and beds
  // side by side. The family sentence below is untouched.
  const claim = occupancyClaim(unit, capacity, isAdult)
  if (claim.kind === 'none') {
    const { sized } = writeInDemand(null, coveringWriteIns(unit), isAdult)
    return withBeds(guestsAndBeds(occupants + sized, beds === '' ? capacity : null))
  }
  if (claim.kind === 'guests') {
    const limit = claim.limit
    const { consumed, sized } = writeInDemand(limit, coveringWriteIns(unit), isAdult)
    const guests = occupants + sized
    if (guests > limit && spanWidth === 0) {
      return withBeds(`Over capacity — ${String(guests)} guests, up to ${String(limit)}`)
    }
    return withBeds(
      `${String(Math.max(0, limit - occupants - consumed))} of ${String(limit)} guest places free`
    )
  }
  // ⚠️ `consumed`, NOT `sized` — DELIBERATE, and the same reviewer who
  // flagged it agreed once the reasoning was in front of them (kindred#2540
  // fix-round FINDING 7, declined by the owner 2026-08-22). The card
  // (`LodgingUnitCard.tsx`) and the map peek (`MapUnitPopover.tsx`) both grade
  // against `sized`, so a 4-bed room with one write-in of 6 and no families
  // shows red `6` on the card and amber `6 of 4` on the map, while this
  // header — reading `consumed` — says plain "0 of 4 beds free". The figure
  // `6` never appears here and `Over capacity` below never fires for it, even
  // though that branch exists and does fire for placed families.
  //
  // Owner ruling, verbatim: "the modal can stay calm — '0 free' is clear
  // enough." This header is the placement moment, and the ruling above (BEDS
  // FREE, not the card's figure) has always framed it as answering "will this
  // party fit in what is left" — "0 of 4 beds free" answers that truthfully
  // on its own, without needing the overage spelled out.
  //
  // The split is BY ROLE, not by surface, and that is the clause that matters:
  // `consumed` is capped at capacity because it answers "how many beds are
  // left", and a remainder cannot go negative. `sized` is deliberately
  // UNCAPPED (`writeInDemand`'s own doc) because it answers "is this over,
  // and by how much" — the question the card's red exists to show. Two
  // different questions, not two copies of one answer that drifted. Do NOT
  // "harmonise" this to `sized` — that is precisely the change the owner
  // declined.
  const { consumed, usable } = writeInDemand(capacity, coveringWriteIns(unit), false)
  // ⚠️ THE WRITE-IN REFUSAL IS GONE, NOT NARROWED AGAIN — kindred#2543, owner
  // ruling 2026-08-29: *"sure modal can follow the floor, roll that fix in as
  // well."* This header carried a sentence of its own,
  // `Sleeps N · occupancy not counted (write-in)`, for a card whose covers were
  // not all sized. That sentence is DELETED rather than left unreachable: the
  // only state that produced it now publishes a number, and the stats bar, the
  // board card's drag marks and the candidate rows beneath this line all
  // publish the same one. The narrowing this replaces was kindred#2503's, and
  // its own comment promised the refusal would narrow rather than disappear —
  // the owner has now struck the remainder of it.
  //
  // `usable`, NOT `known`. `known` asks *"did a human size every party"*;
  // `usable` asks *"was there a capacity this was subtracted from"*, and only
  // the second decides whether a number may be printed. An unsized cover is
  // charged the WHOLE capacity of the unit it NAMES and a party cannot exceed
  // the leaf it sleeps in, so what is left is a FLOOR: reported free ≤ true
  // free. It can only understate, never overstate — and overstating is the
  // direction that would seat a family in a bed that is not there.
  //
  // ⚠️ SO "5 of 10 beds free" MAY BE A FLOOR PRINTED IN A SENTENCE THAT READS
  // AS A FACT, which is the accepted cost rather than an oversight: an unsized
  // occupant who turns out to be one person leaves 7. Verbatim — *"if that
  // slightly undercounts 'real' availability, staff will know that when looking
  // over the shared cabins."* The card's own occupant list names who is in the
  // room, which is where a staff member goes to check.
  //
  // `capacity === null` IS `usable === false` today, in every branch, and both
  // are spelled because only the first narrows `capacity` for the arithmetic
  // below. Reading `usable` rather than re-deriving it is what makes a future
  // branch that renders `consumed` meaningless say so once, in `writeInDemand`,
  // instead of in each of its callers.
  if (capacity === null || !usable) return 'Capacity not recorded'
  // The card's own gate, mirrored — see `spanWidth`'s doc. A spanning
  // placement keeps its figure and loses the claim. `consumed` folds the
  // write-in headcount into `taken` exactly the way `occupants` already did
  // on its own — `consumed` is `0` whenever there is nothing to count.
  const taken = occupants + consumed
  // ⚠️ THE OVER-CAPACITY SENTENCE COUNTS PLACED FAMILIES ONLY, never `taken`
  // (kindred#2540 final scan, FINDING 2). `consumed` is `capacity` on an
  // ancestor cover -- a whole-house let takes the whole card -- so
  // `occupants + consumed` exceeded capacity the moment ANY family was placed
  // in a room inside a let house, and the sentence read `Over capacity — 12
  // placed, sleeps 10` with two people in the room. Twelve is a number nobody
  // recorded, printed under the word "placed".
  //
  // This is NOT the declined FINDING 7. That one asked the header to START
  // shouting over-capacity from `sized`, and the owner ruled the modal stays
  // calm ("0 free is clear enough"). This keeps it calm -- a write-in overage
  // still says `0 of N beds free` -- and only stops the sentence claiming a
  // headcount for beds a whole-card claim took. `taken` still pays for the
  // write-in in the free-bed arithmetic below, unchanged.
  if (occupants > capacity && spanWidth === 0) {
    return `Over capacity — ${String(occupants)} placed, sleeps ${String(capacity)}`
  }
  return `${String(Math.max(0, capacity - taken))} of ${String(capacity)} beds free`
}
