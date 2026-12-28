/**
 * The board's layout, as a pure function over the roster payload.
 *
 * A unit is a SLOT, not a column. A summer bunk column is tall because it
 * holds 10–14 campers; a lodging unit holds nothing, one party, or —
 * rarely — two parties who agreed to share. A property's worth of rooms cannot
 * each be a column, so the board is a wrapping grid of small cards and the arrangement work is
 * all here rather than in JSX.
 *
 * Two invariants this file exists to hold:
 *
 * 1. **A tree draws at its resolved level, never both.** `unitLevel.ts`
 *    (`drawnUnits`) decides that level: a non-combined container never gets a
 *    card, because its halves already report the beds; a combined one draws
 *    ITS OWN row instead of its rooms, so the card carries the measured
 *    whole-house `sleeps` rather than a summed one. A placement naming a code
 *    at the WRONG level — a room whose building is combined, or a container
 *    whose board is split — is mapped onto whatever card currently represents
 *    it (`cardCodesFor`): rolled up to the drawn ancestor, or fanned down to
 *    the drawn DESCENDANTS (`representingCodes`, which stops at the first drawn
 *    node rather than running on to the raw leaves — otherwise a combined
 *    intermediate leaves the fan-down with nothing drawable to land on).
 *
 *    So: nobody falls off the board because of which level they were named at,
 *    with ONE honest exception — a container that has nothing drawable beneath
 *    it at all. There is no card to name, and inventing one would be worse; see
 *    invariant 2.
 * 2. **No party is ever dropped.** A party can be placed somewhere the board
 *    structurally cannot draw. Three ways that happens, not two:
 *
 *    - a unit absent from the payload;
 *    - a merge whose every room is missing;
 *    - a CONTAINER with no drawable rooms — childless (expected workflow: a
 *      building created before its rooms are reparented under it,
 *      owner-confirmed in `unitLevel.ts`), or one whose every room fell out of
 *      the payload.
 *
 *    Those go to `offBoard`, never to the unplaced corner queue (they ARE
 *    placed) and never to nowhere. `buildBoard` is total: every input party
 *    comes out in exactly one of slots / unplaced / offBoard.
 *
 *    "Exactly one" is about the CATEGORY, not the slot. A party holding several
 *    rooms is drawn on each of them, which is why an area's family count reads
 *    distinct `partyKey`s rather than slot entries.
 */
import type { LodgingUnitRow, RosterPartyRow, ShareEligibilityValue } from '../../types/lodging'
import { partyHeadcount } from './householdIdentity'
import { partyKey } from './partyKey'
import {
  buildingsSpanned,
  coveredCodes,
  drawnUnits,
  indexUnitsByCode,
  mapBuildingChain,
  representingCodes,
  wholeBuildingHeld,
} from './unitLevel'

/**
 * The leaf codes a party currently occupies.
 *
 * `unit_codes` is the authority — it is the only field that survives a
 * multi-room placement, where `unit_code` is deliberately `''`. The fallback
 * exists for a payload predating that field rather than as a second opinion.
 *
 * Lives here, beside the grouping that consumes it, because `dragPlacement`
 * reads it too and two answers would let the board draw one thing while a drop
 * resolved against another.
 */
export function occupiedCodes(party: RosterPartyRow): string[] {
  const codes = party.unit_codes ?? []
  if (codes.length > 0) return codes
  const single = party.unit_code ?? ''
  return single.length > 0 ? [single] : []
}

/**
 * The LEAF codes a party occupies — `occupiedCodes` with every container
 * expanded to the rooms beneath it.
 *
 * `occupiedCodes` returns the codes a placement NAMED, and a placement may name
 * a building. A party on a building occupies every room in it, so it genuinely
 * shares a room with a party named at any one of them — but comparing the raw
 * strings puts `'house'` beside `'r1'` and finds no intersection. That is not a
 * merge-only case: with the building SPLIT, the container party fans down onto
 * `r1` and the two are drawn in the same slot, unflagged.
 *
 * A code the payload has no unit for stays as ITSELF rather than being dropped.
 * It is not knowably a container, and dropping it would stop two parties naming
 * one unknown code from overlapping — failing permissive, the direction this
 * whole surface exists to close.
 */
function occupiedLeafCodes(
  party: RosterPartyRow,
  units: LodgingUnitRow[],
  unitsByCode: Map<string, LodgingUnitRow>
): Set<string> {
  // A Set, not an array: a party naming BOTH a container and one of its rooms
  // expands to that room twice, and a duplicate would make the party its own
  // second occupant and flag it against itself.
  const leaves = new Set<string>()
  for (const code of occupiedCodes(party)) {
    const unit = unitsByCode.get(code)
    if (unit === undefined) {
      leaves.add(code)
      continue
    }
    for (const leaf of coveredCodes(unit, units)) leaves.add(leaf)
  }
  return leaves
}

/**
 * How many SPOTS a party consumes.
 *
 * Spots, not bodies, since #1925 and #2046: the server drops blank and
 * placeholder `family_camp_adults` slots from the count, and discounts a
 * child under 18 months at session start. For the households with an
 * infant this figure is deliberately one lower than the names printed beside
 * it — `slotOccupancy`, `partySpots` and `spotsNeeded` all want spots, and
 * the card's own names-chip is #2152's to split out.
 *
 * ⚠️ TWO COPIES OF THIS READ, not one. This doc comment once claimed it was
 * "deliberately the single place it is read"; that was false when written and
 * cost #2046 a re-sweep, so it is worth stating the count exactly. The other
 * is `rosterAttention.partySpots`, whose body is identical. Change one, change
 * both. (It said THREE until #2152: `FamilyDetailsPanel` held the third, and
 * that one turned out to want the PEOPLE number, not this one — it now calls
 * `partyHeadcount`. Deleting a copy by noticing it wanted a different number
 * is the only good way to lose one.)
 *
 * ⚠️ DO NOT COLLAPSE THIS INTO `partyHeadcount`. Only the FALLBACK arm is
 * shared. The reported `party_size` is a SPOT count and must survive: since
 * #1925/#2046 the server drops blank and placeholder adult slots from it AND
 * discounts a child under 18 months, so for a household with an infant it is
 * deliberately one BELOW the headcount. Making the two agree re-creates
 * exactly the bug #2152 fixed, while reading as a tidy-up. `boardLayout.test`
 * asserts both numbers on one infant party so the collapse fails loudly.
 *
 * A reported 0 means NOT STATED, not "nobody" — hence the fall back to the
 * people actually named. That 0 is newly reachable now that the server
 * discounts: a household whose only adult slot holds a placeholder and whose
 * only child is an infant reports zero spots. Recounting the bodies there
 * over-states, which is the safe direction on this surface — it reads as
 * "look at this", where 0 reads as "nothing here".
 *
 * That fallback IS `partyHeadcount` — same adult predicate the server counts
 * by (`namedAdults`), plus every child. It cannot apply the infant rule:
 * `PartyChild` carries `age` as CampMinder's `yy.mm`, which is exactly the
 * field #2046 forbids thresholding, and no birthdate reaches the client. So
 * with nothing reported the spots number and the headcount coincide — that
 * coincidence is the shared part, and the whole of it.
 */
export function partySize(party: RosterPartyRow): number {
  const reported = party.party_size ?? 0
  if (reported > 0) return reported
  return partyHeadcount(party)
}

/** What a card can say about how full it is. */
export interface SlotOccupancy {
  /**
   * People this card accounts for. An UPPER BOUND when `spanWidth > 0` — see
   * below.
   */
  occupants: number
  /**
   * 0 when every party here is wholly inside this card; otherwise how many
   * rooms the widest straddling party holds.
   *
   * Non-zero withholds the over-capacity verdict. Since #2010 a party holding
   * several rooms is drawn on EACH of them, and #2040 deliberately left that
   * rule alone, so the same six people appear on two cards. There is no
   * per-room breakdown to divide them by — `party_size` is one number for the
   * household — and inventing a split is precisely what `sleeps: null`
   * rendering an em dash exists to refuse.
   *
   * Counting the party in full rather than dropping it is the safer of the two
   * errors: it over-states, which reads as "look at this", where counting only
   * the wholly-contained parties would under-state and read as "room for more".
   * `occupiedLeafCodes` names that direction — failing permissive is what this
   * surface exists to close.
   *
   * Withholding only the VERDICT, rather than the figure, is the distinction:
   * a number carrying a marker is context, while "over capacity" is a claim,
   * and a household legitimately spread across two rooms it needs is not over
   * anything.
   *
   * Measured on the 2026 registry after #2040: ZERO parties span cards, down
   * from one, because combining a whole-let building rolls them onto a single
   * card. Owner-confirmed that a straddling household is never joined in one
   * of its rooms by a second family, so in practice such a card holds exactly
   * one party. This is a guard on a reachable-but-currently-empty state.
   */
  spanWidth: number
}

/**
 * Who this card holds, and whether it can speak for all of them.
 *
 * Reads `coveredCodes` and `occupiedLeafCodes` — the same two primitives
 * `overlappingPartyKeys` uses — rather than re-deriving "is this party inside
 * this card". #2040 records what re-deriving costs: the overlap rule was fixed
 * at the slot level and immediately came back one level down in `FamilyCard`,
 * because the second copy had not been told.
 */
export function slotOccupancy(slot: BoardSlot, units: LodgingUnitRow[]): SlotOccupancy {
  const unitsByCode = indexUnitsByCode(units)
  const covered = new Set(coveredCodes(slot.unit, units))
  let occupants = 0
  let spanWidth = 0
  for (const party of slot.parties) {
    occupants += partySize(party)
    const leaves = occupiedLeafCodes(party, units, unitsByCode)
    // `some`, not `every`: a party naming its own room AND the building above
    // it expands to a superset, and any single uncovered leaf is enough to say
    // this card cannot speak for the whole placement.
    const straddles = [...leaves].some((leaf) => !covered.has(leaf))
    if (straddles) spanWidth = Math.max(spanWidth, leaves.size)
  }
  return { occupants, spanWidth }
}

/**
 * Area colour, §3.10 — a SECONDARY channel.
 *
 * Eight hues is at the limit of distinguishability, so nothing may depend on
 * telling violet from rose: the section headers do the actual grouping and
 * this degrades to decoration. Mid-lightness on purpose, so one value reads on
 * both the light and the dark card.
 */
export const AREA_HUES = [
  'hsl(160 45% 42%)',
  'hsl(38 75% 50%)',
  'hsl(196 55% 45%)',
  'hsl(92 40% 40%)',
  'hsl(268 38% 56%)',
  'hsl(220 48% 55%)',
  'hsl(348 52% 55%)',
  'hsl(24 42% 46%)',
] as const

/**
 * Staff-facing wording for the share verdict, defined ONCE.
 *
 * These phrasings are load-bearing, not cosmetic. The Family Camp form has no
 * refusal option, so `declined` is the absence of a share request rather than a
 * recorded "no" — most form-declined households for 2026 had asked to be
 * housed NEAR someone. Saying they "declined" puts a claim in a staff member's
 * mouth that the family never made.
 *
 * The slot flag and the card chip render the same concepts, so they read from
 * here rather than each holding their own literal: a correction applied to one
 * copy and not the other is exactly how the wrong wording comes back.
 */
export const SHARE_WORDING = {
  /** Sentence fragment: "N families <…>". */
  declined: 'did not request sharing',
} as const

/** The same phrase as a standalone chip label. One source, two positions. */
export function shareWordingChip(phrase: string): string {
  return phrase.charAt(0).toUpperCase() + phrase.slice(1)
}

/** A shared unit holding somebody who did not consent to sharing it. */
export interface ConsentFlag {
  /** Parties whose resolved answer declines sharing. */
  declinedCount: number
  /**
   * Parties silent on BOTH forms. Counted separately from `declinedCount`
   * because the remedy differs — chase the form rather than move the family —
   * and because reporting "declined" about a household that answered nothing
   * is a claim staff cannot defend to that household.
   */
  unansweredCount: number
  /** Ready to render beside the slot. Never the medical narrative. */
  reason: string
  /**
   * Only Adult Reg cards share this room (OD-52). Their form asks no share
   * question, so this is a neutral fact, never a warning. Absent otherwise.
   */
  notAsked?: true
}

/**
 * One area's shorthand at a given depth: initials for a multi-word name,
 * leading letters for a single word. Depth 1 is the two-character form.
 */
function shorthand(name: string, depth: number): string {
  const words = name.split(/[^A-Za-z0-9]+/).filter((word) => word.length > 0)
  if (words.length === 0) return 'XX'
  const first = words[0] ?? ''
  const second = words[1]
  if (second === undefined) return first.slice(0, Math.max(2, depth + 1)).toUpperCase()
  return (first.slice(0, depth) + second.charAt(0)).toUpperCase()
}

/** How far `shorthand` will deepen before falling back to a numeric suffix. */
const MAX_TOKEN_DEPTH = 6

/**
 * A short, URL-safe token per area, keyed by `BoardArea.key`.
 *
 * Collapse state lives in the query string (`?closed=GT&closed=HC`), so each
 * area needs a name that survives a URL. `key` cannot do it — it is
 * `code::name`, which needs escaping and puts the camp's own area names into a
 * link that gets pasted into tickets and chat.
 *
 * The registry's `area_code` cannot do it either, and that was the first
 * attempt. It is hand-entered and ragged — two letters for some areas, four
 * for others — so the URL read as though the widths meant something. Deriving
 * the token instead makes every area two characters and drops a dependency on
 * a field nothing else on this board reads.
 *
 * WHY THIS TAKES THE WHOLE SET. Two characters is not always enough, and no
 * pure function of one name can fix that: two real areas on the 2026 registry
 * reduce to the same two letters, because their first words share a common
 * prefix and their second words share a first letter. So the colliding group
 * — and only that group — deepens a letter at a time until its members are
 * distinct, leaving every other area's token, and every link already holding
 * it, untouched.
 *
 * Stability: a token depends on its own name and on the names it clashes with,
 * never on position or on the number of areas. Adding an unrelated area cannot
 * move it. Adding one that clashes can, which is the honest cost of a short
 * token and is why the deepening is deterministic rather than first-come.
 */
export function areaTokens(
  areas: ReadonlyArray<Pick<BoardArea, 'key' | 'name'>>
): Map<string, string> {
  // Sorted by key so the last-resort suffix below is stable across payload
  // orders, exactly as the hue assignment is.
  const ordered = [...areas].sort((left, right) => left.key.localeCompare(right.key))
  const depths = new Map(ordered.map((area) => [area.key, 1]))

  for (let round = 0; round < MAX_TOKEN_DEPTH; round++) {
    const claimants = new Map<string, string[]>()
    for (const area of ordered) {
      const token = shorthand(area.name, depths.get(area.key) ?? 1)
      claimants.set(token, [...(claimants.get(token) ?? []), area.key])
    }
    const clashing = [...claimants.values()].filter((keys) => keys.length > 1)
    if (clashing.length === 0) break
    for (const keys of clashing) {
      for (const key of keys) depths.set(key, (depths.get(key) ?? 1) + 1)
    }
  }

  // Two names that are identical after stripping punctuation would still tie
  // at every depth. A numeric suffix is the floor, so a token is never blank
  // and never duplicated.
  const taken = new Set<string>()
  const tokens = new Map<string, string>()
  for (const area of ordered) {
    const base = shorthand(area.name, depths.get(area.key) ?? 1)
    let token = base
    let suffix = 2
    while (taken.has(token)) token = `${base}${String(suffix++)}`
    taken.add(token)
    tokens.set(area.key, token)
  }
  return tokens
}

/** One unit card: the room, whoever is in it, and whether that is a problem. */
export interface BoardSlot {
  unit: LodgingUnitRow
  parties: RosterPartyRow[]
  consent: ConsentFlag | null
}

export interface BoardArea {
  /** Area code and name together — see `areaKey`. */
  key: string
  name: string
  hue: string
  slots: BoardSlot[]
  partyCount: number
  /**
   * How many distinct buildings the area's DRAWN slots span — kindred#2009.
   *
   * Reads `slots`, the same set `slots.length` (rooms) counts, not just the
   * occupied ones: a static fact about how this area's inventory is carved
   * up into buildings, the same way "rooms" is a static fact about its
   * inventory rather than a count of who is in it. `buildingsSpanned`
   * (`unitLevel.ts`) is the one definition — the immediate-parent grain
   * ruled on #2008, so a two-half house counts as two buildings here too.
   */
  buildingCount: number
}

export interface BoardModel {
  areas: BoardArea[]
  /** Not placed anywhere. Unordered — the corner queue sorts by surname. */
  unplaced: RosterPartyRow[]
  /** Placed, but on something the board cannot draw a card for. */
  offBoard: RosterPartyRow[]
}

/**
 * Bucket key for an area.
 *
 * Keyed on the code AND the name because the code alone is not unique: the
 * API sends `area_code: ""` for anything it cannot resolve, so two differently
 * named areas would share a bucket and the second one's name would be
 * silently discarded along with its heading.
 */
function areaKey(unit: LodgingUnitRow): string {
  return `${unit.area_code ?? ''}::${unit.area_name ?? ''}`
}

function areaName(unit: LodgingUnitRow): string {
  const name = unit.area_name ?? ''
  return name.length > 0 ? name : 'Unassigned area'
}

/**
 * The Manage screen's area rank (kindred#2076) — `lodging_areas.sort_order`,
 * carried through on every unit in the area. 0 for a unit with no expanded
 * area, the same value an unranked area's `sort_order` reads as.
 */
function areaSortOrder(unit: LodgingUnitRow): number {
  return unit.area_sort_order ?? 0
}

/**
 * The exact ROOM set a party claims, as a stable grouping key — the input to
 * `overlappingPartyKeys`'s `H <= N` guard, which is described in full on that
 * function below.
 *
 * Takes the ALREADY-EXPANDED leaf set (`occupiedLeafCodes`), never the codes
 * the placement happened to name. That is kindred#2371: keyed on named codes,
 * one container naming two rooms scored N = 1 and fell out of the grouping
 * entirely, so two households on one house flagged "did not request sharing"
 * while two households naming that house's two rooms explicitly were correctly
 * guarded — the identical claim, split into two answers by nothing but which
 * spelling the placement used. `overlappingPartyKeys` measures the overlap in
 * ROOMS, so the ambiguity that excuses one has to be measured in rooms too —
 * otherwise the guard is answering a different question from the one that
 * fired.
 */
function mergeGroupSignature(leaves: ReadonlySet<string>): string | null {
  // ONE claimed room is a confirmed claim on it, whatever named it. Two
  // households there is a genuine same-room share and must still flag: H = 2
  // exceeds N = 1, so this is the H > N arm of the same rule, not an exception
  // to it.
  if (leaves.size < 2) return null
  // U+0000 joins, never a space: it cannot occur inside a unit code, so two
  // different code sets can never collide on one signature. Written as the
  // ESCAPE and never as a raw byte — a literal NUL in the file makes grep
  // classify this whole source as binary, and
  // `scripts/dev/verify-no-hardcoded-lodging.sh` passes `-I`, so the lodging
  // name guard would skip every line of this file without reporting anything.
  return [...leaves].sort().join('\u0000')
}

/**
 * Which of these parties share an occupied LEAF code with at least one
 * OTHER party in the list — keyed by `partyKey`, the project's one stable
 * identity for a roster party.
 *
 * THE ONE DEFINITION OF OVERLAP. A combined container rolls every one of its
 * rooms' parties onto one slot (`indexPayload`'s roll-up), so two households
 * in DISJOINT rooms of one building land in the same slot that a plain leaf
 * would only ever hold for parties genuinely sharing a room.
 * `docs/architecture/lodging-occupancy.md` is explicit that this is
 * legitimate: "An extended family spanning two or more registrations may
 * occupy one house together, each registration in its own room. This is not
 * sharing a unit." Sharing is a concern only when occupied LEAF codes
 * intersect — not merely when two parties land in the same slot, and not
 * merely when two parties land on the same CARD.
 *
 * `consentFlag` below (the slot-level amber flag) and `LodgingUnitCard`'s
 * per-party `sharedSlot` (the card-level "did not request sharing" chip on
 * `FamilyCard`) both read this ONE routine rather than each re-deriving "do
 * these parties overlap" in their own words. That duplication is exactly how
 * the bug this function fixes came back one level down in task-11's first
 * round: the slot flag was gated on overlap, but `FamilyCard`'s `sharedSlot`
 * was still `parties.length > 1` — a merged card's two disjoint-room
 * households still chipped "did not request sharing", the identical bug
 * restated per-party instead of per-slot.
 *
 * Reads `occupiedLeafCodes` — `occupiedCodes`, the same authority the board and
 * `dragPlacement` use, with every named CONTAINER expanded to the rooms beneath
 * it. The expansion is why `units` is a parameter: without it the comparison is
 * of names rather than of rooms, and a party on a building does not overlap a
 * party in that building's room. A plain leaf slot is unaffected either way —
 * its parties all name that one leaf code, which expands to itself and
 * trivially overlaps every other party there, exactly as before this existed.
 *
 * GUARDS the two-unit-alias case (kindred#2339). A `lodging_unit_aliases` row
 * mapping one alias string to two-or-more units writes the WHOLE member set
 * onto every household that resolves through it — `lodging_assignments_sync.go`
 * (`placementFor`) records an alias's member set verbatim and deliberately does
 * not judge it (`docs/architecture/lodging-occupancy.md`: that judgement
 * belongs where a human chooses, not the ingest). Two DIFFERENT households
 * independently resolving through the SAME alias then each claim the identical
 * N-room set, which reads exactly like both parties sharing every one of those
 * rooms unless this is guarded — the rule this function applies (also stated at
 * `lodging_unit_aliases` and in `docs/reference/lodging-registry.md`): H
 * households all claiming the same N-unit set is only evidence of a real
 * double-booking once H exceeds N. At H <= N the assignment is ambiguous — one
 * household per unit fits, staff just have not said which — and must not read
 * as a confirmed share. `mergeGroupSignature` (above) and
 * `isAmbiguousMergePair` (inside this function) apply this ONLY to a pair drawn
 * from the identical room-set group; a third party outside the group sharing
 * one of those same leaves still flags normally, on either side of the pair —
 * failing permissive is what the rest of this function already does, and the
 * guard narrows nothing beyond the exact ambiguous case.
 *
 * THE ALIAS IS NOT THE ONLY ROUTE IN (kindred#2371). Two households each named
 * at ONE CONTAINER claim that container's rooms just as much as two households
 * naming those rooms explicitly — `occupiedLeafCodes` expands both to the same
 * leaves. Until #2371 the group was keyed on the codes a placement NAMED, so a
 * single container scored N = 1 and never entered the grouping at all: the
 * alias spelling was guarded and the container spelling flagged "did not
 * request sharing", from one identical claim. Keying the group on the EXPANDED
 * rooms is what makes the two routes one route. The guard and the overlap must
 * be measured on the same thing, which is why `leavesByParty` below is computed
 * once and read by both — a second, differently-derived reading of "which rooms
 * is this party in" is the shape every bug in this doc comment has taken.
 */
export function overlappingPartyKeys(
  parties: RosterPartyRow[],
  units: LodgingUnitRow[]
): Set<string> {
  const unitsByCode = indexUnitsByCode(units)

  // Expanded ONCE, then used for both the grouping and the overlap. Two
  // separate expansions is how the guard and the thing it guards drifted apart
  // in the first place (kindred#2371).
  const leavesByParty = new Map<RosterPartyRow, Set<string>>()
  for (const party of parties) {
    leavesByParty.set(party, occupiedLeafCodes(party, units, unitsByCode))
  }

  // Group parties by the exact ROOM set they claim. A group no larger than the
  // set it claims (H <= N) is the ambiguous case — an alias that wrote the
  // whole member set onto each household, or a container that expands to the
  // same rooms for each. `isAmbiguousMergePair` below reads this to skip
  // mutual attribution WITHIN one such group only.
  const partySignature = new Map<string, string>()
  const groupMembers = new Map<string, Set<string>>()
  const groupSize = new Map<string, number>()
  for (const party of parties) {
    const leaves = leavesByParty.get(party) ?? new Set<string>()
    const signature = mergeGroupSignature(leaves)
    if (signature === null) continue
    const key = partyKey(party)
    partySignature.set(key, signature)
    groupSize.set(signature, leaves.size)
    const members = groupMembers.get(signature) ?? new Set<string>()
    members.add(key)
    groupMembers.set(signature, members)
  }
  const isAmbiguousMergePair = (keyA: string, keyB: string): boolean => {
    const signature = partySignature.get(keyA)
    if (signature === undefined || signature !== partySignature.get(keyB)) return false
    return (groupMembers.get(signature)?.size ?? 0) <= (groupSize.get(signature) ?? 0)
  }

  const ownersByCode = new Map<string, RosterPartyRow[]>()
  for (const party of parties) {
    for (const code of leavesByParty.get(party) ?? []) {
      const owners = ownersByCode.get(code)
      if (owners) owners.push(party)
      else ownersByCode.set(code, [party])
    }
  }

  const overlapping = new Set<string>()
  for (const owners of ownersByCode.values()) {
    if (owners.length < 2) continue
    for (let i = 0; i < owners.length; i++) {
      const ownerA = owners[i]
      if (ownerA === undefined) continue
      for (const ownerB of owners.slice(i + 1)) {
        const keyA = partyKey(ownerA)
        const keyB = partyKey(ownerB)
        if (isAmbiguousMergePair(keyA, keyB)) continue
        overlapping.add(keyA)
        overlapping.add(keyB)
      }
    }
  }
  return overlapping
}

/**
 * Which of these parties hold an entire building, keyed by `partyKey` —
 * kindred#2008's placement marker.
 *
 * Read against each party's OWN occupied leaves (`occupiedLeafCodes`), never
 * the slot's combined membership. Two households splitting one combined
 * house between disjoint rooms is the Front/Back case `overlappingPartyKeys`
 * already treats as NOT a share of a room; it is likewise not a whole-
 * building HOLD for either one of them individually, even though the CARD
 * they share is structurally the whole building — the marker is about a
 * placement, not a card. See `unitLevel.ts`'s `wholeBuildingHeld` for the
 * grain (immediate parent, ruled on #2008) and why a one-room "building" can
 * never qualify.
 *
 * PERSON-GRAIN PARTIES NEVER QUALIFY (kindred#2771, owner ruling
 * 2026-09-23). The badge says a FAMILY holds a building; an adult-weekend
 * guest is never a family, whatever they structurally occupy. Left ungated,
 * this would mark every guest placed at a multi-room building — the shape
 * `wholeBuildingHeld` requires (`group.length > 1`) is exactly how most
 * adult-weekend cabins are registered. Skipped before the leaf walk rather
 * than filtered after, so a guest never even pays for the registry lookup.
 *
 * An Adult Reg adult's own card on a FAMILY board (OD-52) is person-grain too,
 * but it is not a guest: staff read it as they read a household, so it takes
 * the mark a household in the same rooms would.
 */
export function wholeBuildingHolders(
  parties: RosterPartyRow[],
  units: LodgingUnitRow[]
): Set<string> {
  const unitsByCode = indexUnitsByCode(units)
  const holders = new Set<string>()
  for (const party of parties) {
    if (party.grain === 'person' && !party.adult_reg) continue
    const leaves = occupiedLeafCodes(party, units, unitsByCode)
    if (wholeBuildingHeld(leaves, units)) holders.add(partyKey(party))
  }
  return holders
}

/**
 * Consent flagging, on the resolved ELIGIBILITY rather than the registration
 * gate.
 *
 * Share intent lives in two CampMinder fields asked at different times. Staff
 * treat the later Family Camp information form as authoritative, and the Go
 * ingest resolves the two into one verdict — see DeriveShareEligibility. This
 * function reads that verdict and never re-derives it.
 *
 * WHY NOT THE GATE. `share_cabin_gate` is the registration answer alone, and
 * flagging on it was wrong in both directions on 2026 data: a few households
 * said no at registration and then named a partner on the form (flagged, though
 * legitimately placed), while many more said yes-or-maybe and then declined on
 * the form (silent, and read as permissive). The silent direction is far larger
 * than the noisy one, which is why it moved.
 *
 * WORDING IS LOAD-BEARING. The form has no "we do not want to share" option —
 * the four live choices are NEAR / "No requests" / WITH-named /
 * WITH-similarly-aged — so `declined` is always the ABSENCE of a WITH token,
 * never a recorded refusal. Most form-declined households for 2026 had
 * asked to be housed NEAR someone. Saying they "declined" would put a claim in
 * a staff member's mouth that the family never made; "did not request sharing"
 * is true of all of them.
 *
 * `named` does not flag. Mutuality needs request names resolved to households
 * (spec §7.3, unbuilt), and `named` is most of the eligible pool, so flagging
 * it would fire mostly on the legitimate case. The panel shows the names and
 * staff judge — which is the resolution C1 already settled on after §11's
 * own claim about the one flagged unit turned out to be false.
 */
export function consentFlag(
  parties: RosterPartyRow[],
  units: LodgingUnitRow[]
): ConsentFlag | null {
  if (parties.length < 2) return null

  // The rule is OVERLAP, not co-location on one card — see
  // `overlappingPartyKeys`. `units` is passed through for the container
  // expansion that makes the overlap a comparison of ROOMS rather than of the
  // names a placement happened to use.
  //
  // The overlapping subset is then the SUBJECT of everything below, not just
  // the trigger for it. A combined house rolls every room's party onto one
  // slot, so a family alone in its own room sits beside a pair genuinely
  // sharing another; counting it would put a family in the reason line that
  // `docs/architecture/lodging-occupancy.md` says is not sharing at all
  // ("each registration in its own room. This is not sharing a unit"). That
  // is the same bug as gating on `parties.length > 1`, one level further in —
  // it survived the slot-level and per-party fixes because a card mixing
  // sharers with non-sharers is the only shape that exposes it, and 2026's
  // combined houses hold two disjoint parties apiece.
  const overlapping = overlappingPartyKeys(parties, units)
  if (overlapping.size === 0) return null
  const sharing = parties.filter((party) => overlapping.has(partyKey(party)))

  // Adult weekends have NO share question at all -- the fields are partition
  // ["Camper"] and no Adult-Share field exists -- so a person-grain party
  // carries no answer to judge. Returning null here is not "no problem found",
  // it is "not checked" -- and nothing on the board says which: the slot draws
  // no flag, exactly as one that was checked and is fine does. Read off
  // `sharing` for the same reason the counts are: a person-grain party in its
  // own room is not part of the question being asked about the ones that
  // overlap.
  //
  // An Adult Reg card on a Family Camp board (OD-52) is person grain too, but
  // the family beside it WAS asked, so it must not silence that family's
  // answer. Adult Reg cards are set aside and the rest judged as usual.
  if (sharing.some((party) => party.grain === 'person' && party.adult_reg !== true)) return null
  const judged = sharing.filter((party) => party.adult_reg !== true)
  if (judged.length === 0) {
    return {
      declinedCount: 0,
      unansweredCount: 0,
      notAsked: true,
      reason: 'Sharing not asked (Adult Reg)',
    }
  }

  let declinedCount = 0
  let unansweredCount = 0
  for (const party of judged) {
    // Absent eligibility is UNKNOWN, never open. These columns are written by
    // family_camp_derived, so they are empty until it re-runs, and empty must
    // fall to the side that does not consent.
    const eligibility: ShareEligibilityValue = party.share?.eligibility ?? 'unknown'
    switch (eligibility) {
      case 'declined':
        declinedCount += 1
        break
      case 'unknown':
        unansweredCount += 1
        break
      case 'open':
      case 'named':
        // Both consent to sharing. `named` is not verified mutual — that needs
        // request names resolved to households (spec §7.3, unbuilt) — so the
        // panel shows the names and staff judge. Flagging it would fire on the
        // majority of eligible households.
        break
      case 'not_asked':
        // An Adult Reg own card's verdict. Those are filtered out above; one
        // reaching here would still be unjudged, never a warning.
        break
      default: {
        // Exhaustiveness guard. An implicit default would route a NEW
        // eligibility value into the consenting arm above — failing permissive,
        // which is the exact direction this whole surface exists to close.
        // A fifth value must break the build, not silently consent.
        const unhandled: never = eligibility
        throw new Error(`Unhandled share eligibility: ${String(unhandled)}`)
      }
    }
  }

  if (declinedCount === 0 && unansweredCount === 0) return null
  return {
    declinedCount,
    unansweredCount,
    reason: consentReason(declinedCount, unansweredCount),
  }
}

/**
 * Wording for a consent flag. Reports only what was RECORDED.
 *
 * "did not request sharing" rather than "declined": the form has no refusal
 * option, so this state is the absence of a share request, and most of the
 * households in it asked to be housed near someone instead.
 */
function consentReason(declinedCount: number, unansweredCount: number): string {
  const parts: string[] = []
  if (declinedCount > 0) {
    parts.push(
      declinedCount === 1
        ? `1 family ${SHARE_WORDING.declined}`
        : `${String(declinedCount)} families ${SHARE_WORDING.declined}`
    )
  }
  if (unansweredCount > 0) {
    parts.push(
      unansweredCount === 1
        ? "1 family hasn't answered the cabin form"
        : `${String(unansweredCount)} families haven't answered the cabin form`
    )
  }
  return parts.join(', ')
}

/**
 * Index a payload into the pieces both the board and its tab count need.
 *
 * `drawn` is the ONE definition of which units get a card. The tab count and
 * the board read it through the same function on purpose — two copies of the
 * predicate is how a tab starts promising a number of cards the board does not
 * draw.
 */
/**
 * Whether this unit is inventory the weekend is planned against.
 *
 * About a fifth of the property's leaf units are permanent full-time staff housing
 * (per the lodging registry), occupied by staff who are not enrolled per
 * session and so never appear on a roster. None of them has a measured
 * `sleeps` — nobody has ever counted their beds, because they were never
 * inventory. Their cards are always empty, and since drag placement every drawn
 * card is an enabled drop target — an empty card reads as a room a family can
 * be dropped into, which is how a family lands in an occupied staff cabin.
 *
 * Read off RESOLVED availability rather than the standing role, because a
 * staff cabin can be released to families for one weekend and hiding the
 * cabin staff just released would make that capability useless. The converse
 * is deliberately NOT symmetric: a family cabin held back this weekend — a
 * burst pipe, say — keeps its card and gets a "Held" badge, because it is
 * still inventory and staff reason about adjacency. See `unitBadges.ts`:
 * reserved units are badged, not hidden.
 */
function isPlanningInventory(unit: LodgingUnitRow): boolean {
  return unit.inventory_class !== 'staff_default' || unit.is_family_available === true
}

/**
 * Which card currently REPRESENTS each named unit code, plus the cards this
 * payload draws at all.
 *
 * Extracted out of `indexPayload`'s closure so the compare modal can name a
 * placement the way the board draws it (`boardPlacementNamer` below) without a
 * second walk of its own. It is returned as a closure over two indexes because
 * building those is the expensive half and every caller asks repeatedly.
 */
export function cardCodeResolver(units: LodgingUnitRow[]): {
  drawn: LodgingUnitRow[]
  cardCodesFor: (named: string) => string[]
} {
  const unitsByCode = indexUnitsByCode(units)

  // Which units get a card, at each tree's resolved level. Replaces the old
  // "every non-container leaf" rule: a combined container IS a card now, and
  // the rooms it replaces are not.
  const candidates = drawnUnits(units)
  const drawnByCode = new Map(candidates.map((unit) => [unit.code, unit]))

  // A placement names leaves, or a container, or a mix. Map each named code
  // onto the card that currently REPRESENTS it — itself if it is drawn, else
  // the nearest drawn ancestor (rolled up), else every drawn leaf it covers
  // (fanned down). Nobody falls off the board at any draw level.
  const cardCodesFor = (named: string): string[] => {
    if (drawnByCode.has(named)) return [named]
    const unit = unitsByCode.get(named)
    if (unit === undefined) return []
    // Roll up: walk to the drawn ancestor.
    //
    // REJECTED as the "whole building" grain for #2008/#2009, deliberately.
    // This walk stops at the nearest DRAWN ancestor, which depends on
    // `is_combined` — a VIEW-level fact that flips when staff merge or split
    // a card — not on registry structure. Using it for "whole building"
    // would make the same placement read as holding a whole building only
    // while its house happens to be combined, and stop the moment somebody
    // splits it back to rooms. #2008 ruled a purely structural grain instead
    // (immediate parent, never walk-to-root either) — see `buildingKey` and
    // `buildingGroups` in `unitLevel.ts`, which this function does not call
    // and must not be made to.
    let cursor = unit
    const seen = new Set<string>()
    while ((cursor.parent_code ?? '') !== '' && !seen.has(cursor.code)) {
      seen.add(cursor.code)
      const parent = unitsByCode.get(cursor.parent_code ?? '')
      if (parent === undefined) break
      if (drawnByCode.has(parent.code)) return [parent.code]
      cursor = parent
    }
    // Fan down: a container drawn below itself. The DRAWN DESCENDANTS, not the
    // drawn leaves — `coveredCodes` would walk past a combined intermediate to
    // rooms that are not drawn, filter to nothing, and rail a party off a board
    // that is showing the very card representing it.
    return representingCodes(unit, units, new Set(drawnByCode.keys()))
  }

  return { drawn: candidates, cardCodesFor }
}

/**
 * What the BOARD calls a placement, given the codes it names.
 *
 * THE BOARD IS THE AUTHORITY on a placement's name (owner ruling, 2026-08-28).
 * `RosterParty.unit_name` is a pure function of the assignment row's arity --
 * one unit gives that unit's name, 2+ gives them joined with " + " -- so a
 * family holding all of a combined house reads as `Delta 1 + Delta 2`
 * while the board it is describing draws ONE card headed `Delta House`. Staff were
 * shown the rooms for a house nobody had split.
 *
 * The answer runs through `cardCodeResolver`, the board's OWN roll-up, rather
 * than a second rule of its own: name the cards the placement lands on, in the
 * order it named them, joined the way the roster joins a merged slot. That
 * makes it follow `is_combined` -- the resolved per-scenario draw level -- so
 * splitting the house on the board renames the placement to its rooms, and
 * merging it renames it back, which is exactly what the ruling asks for.
 *
 * "" means THE BOARD HAS NO ANSWER, not "unplaced": an empty `codes` and a code
 * the registry has never heard of both land there, and the caller is expected
 * to keep its own fallback for the second case.
 */
export function boardPlacementNamer(units: LodgingUnitRow[]): (codes: readonly string[]) => string {
  const { cardCodesFor } = cardCodeResolver(units)
  return joinUnitNames(units, cardCodesFor)
}

/**
 * What a placement calls ITSELF -- the units it names, named, with no roll-up.
 *
 * `boardPlacementNamer` is the label; this is the footnote beside it. The two
 * part company on exactly the case the compare modal has to explain: a mirror
 * row naming ONE room and a scenario row naming the combined house above it
 * roll up to the ONE card the board draws, so both sides read `Delta House`
 * under a `Different cabin` pill. Naming the units each side actually holds is
 * what says why. See `withDetail` in `ScenarioCompareModal`.
 *
 * A house against its COMPLETE room set is a different thing and does not
 * reach that footnote: the compare decides its verdict on the rooms each side
 * occupies, so those two are one placement and read `Same cabin`.
 *
 * It is the SAME derivation as the roll-up -- the same registry names, joined
 * the same way -- differing only in the expansion, so the two can never spell
 * one unit two ways. "" carries the same meaning it does above: the registry
 * had no answer, not "unplaced".
 */
export function placementUnitNamer(units: LodgingUnitRow[]): (codes: readonly string[]) => string {
  return joinUnitNames(units, (code) => [code])
}

/**
 * The rooms of ONE card that a placement names -- what each occupant of a
 * building drawn as one card has over its name (kindred#2458). The same names
 * as `placementUnitNamer`, kept to the units beneath `unit` at any depth, so a
 * placement in two buildings names each building's rooms on its own card.
 *
 * "" for a placement on the card itself or on a building above it: it names no
 * room, and the owner struck the card's "Whole building" words (kindred#2072).
 * Always "" on a single room, which has nothing beneath it.
 *
 * NOT `occupiedLeafCodes`, which turns a whole-building placement into every
 * room and would print them all.
 */
export function roomNamerFor(
  unit: LodgingUnitRow,
  units: LodgingUnitRow[]
): (codes: readonly string[]) => string {
  const unitsByCode = indexUnitsByCode(units)
  const nameUnits = placementUnitNamer(units)
  const isBeneath = (code: string) => {
    const named = unitsByCode.get(code)
    if (named === undefined || named.code === unit.code) return false
    return mapBuildingChain(named, unitsByCode).some((above) => above.code === unit.code)
  }
  return (codes) => (codes.includes(unit.code) ? '' : nameUnits(codes.filter(isBeneath)))
}

/**
 * The one derivation both namers run: expand each named code, name what comes
 * back, join. Shared rather than written twice because a second copy is how a
 * footnote starts punctuating a house differently from the label above it.
 */
function joinUnitNames(
  units: LodgingUnitRow[],
  expand: (code: string) => string[]
): (codes: readonly string[]) => string {
  const nameByCode = new Map(units.map((unit) => [unit.code, unit.name]))
  return (codes: readonly string[]): string =>
    // De-duplicated for the same reason `indexPayload` de-duplicates: a party
    // naming two rooms of one combined house lands on that house ONCE, and a
    // name of "Delta House + Delta House" would be the label form of drawing it twice.
    [...new Set(codes.flatMap(expand))]
      .map((code) => nameByCode.get(code) ?? '')
      .filter((name) => name !== '')
      // The separator the roster's own merged-slot label uses, so a fallback
      // to `unit_name` never changes the punctuation under staff.
      .join(' + ')
}

/** Somebody is written into this space itself or a room of it, not only for the building around it. */
export function hasWriteInInside(unit: LodgingUnitRow): boolean {
  return (unit.write_ins ?? []).some((cover) => cover.relation !== 'ancestor')
}

function indexPayload(parties: RosterPartyRow[], units: LodgingUnitRow[]) {
  const { drawn: candidates, cardCodesFor } = cardCodeResolver(units)

  const partiesByCode = new Map<string, RosterPartyRow[]>()
  const unplaced: RosterPartyRow[] = []
  const offBoard: RosterPartyRow[] = []

  for (const party of parties) {
    const isPlaced = (party.unit_name ?? '').length > 0
    if (!isPlaced) {
      unplaced.push(party)
      continue
    }
    // De-duplicated: a party naming two rooms of one combined house must land
    // on that house ONCE, not twice.
    const codes = [...new Set(occupiedCodes(party).flatMap(cardCodesFor))]
    // Placed, but on nothing this board can draw. Either a code the payload has
    // no unit for, or a container with nothing drawable beneath it — childless,
    // or every room missing. There is no card to put it on, but it IS placed
    // and the unplaced rail would be a lie.
    if (codes.length === 0) {
      offBoard.push(party)
      continue
    }
    // A party holding several rooms appears on each of them. That is the point:
    // rooms it occupies rendered empty is what sent staff to the wrong cabin.
    for (const code of codes) {
      const bucket = partiesByCode.get(code)
      if (bucket) bucket.push(party)
      else partiesByCode.set(code, [party])
    }
  }

  // A deactivated room is not bookable, and staff housing was never planning
  // inventory at all, so both clutter the board — unless somebody is still in
  // one, in which case hiding it would drop them.
  const drawn = candidates.filter(
    (unit) =>
      (unit.is_active !== false && isPlanningInventory(unit)) ||
      (partiesByCode.get(unit.code)?.length ?? 0) > 0 ||
      hasWriteInInside(unit)
  )

  return { drawn, partiesByCode, unplaced, offBoard }
}

export function buildBoard(parties: RosterPartyRow[], units: LodgingUnitRow[]): BoardModel {
  const { drawn, partiesByCode, unplaced, offBoard } = indexPayload(parties, units)

  // `partyKeys` rather than a running total: a family holding four rooms sits
  // on four slots, and the header says "families", not cards. Counting the
  // slot entries would report four families standing where one is.
  const buckets = new Map<
    string,
    { name: string; sortOrder: number; slots: BoardSlot[]; partyKeys: Set<string> }
  >()
  for (const unit of drawn) {
    const slotParties = partiesByCode.get(unit.code) ?? []
    const consent = consentFlag(slotParties, units)

    const key = areaKey(unit)
    const bucket = buckets.get(key) ?? {
      name: areaName(unit),
      sortOrder: areaSortOrder(unit),
      slots: [],
      partyKeys: new Set<string>(),
    }
    // Sorted explicitly below, NOT trusted from payload order: `drawnUnits`
    // (unitLevel.ts) walks the registry tree breadth-first, so a unit's
    // depth in the tree — not its name — decided its position here, and
    // containers drew ahead of other buildings' rooms regardless of name
    // (kindred#2514). Push in whatever order arrives; sort after the loop.
    bucket.slots.push({ unit, parties: slotParties, consent })
    for (const slotParty of slotParties) bucket.partyKeys.add(partyKey(slotParty))
    buckets.set(key, bucket)
  }

  // A unit's position WITHIN its area, sorted here rather than trusted from
  // the payload (kindred#2514) — `(area_sort_order, name)`. Every unit in one
  // bucket shares an area, so `area_sort_order` is already constant within
  // it; this sorts by name in practice, and carries the area term only so a
  // bucket's ordering rule reads the same as the areas' own below.
  for (const bucket of buckets.values()) {
    bucket.slots.sort((a, b) => {
      const orderDiff = areaSortOrder(a.unit) - areaSortOrder(b.unit)
      if (orderDiff !== 0) return orderDiff
      // `numeric: true` so "Cedar 10" sorts after "Cedar 9", not ahead of
      // "Cedar 2" — plain localeCompare treats the trailing number as a
      // string and puts "1…" before "2…". Every production area's
      // numbering is single-digit today, which is why a plain compare
      // shipped unnoticed in review, but summer's equivalent sort
      // (`BunkingBoardByArea.tsx`) already numeric-compares for exactly
      // this reason, and the board must not regress it (review finding on
      // kindred#2518).
      return a.unit.name.localeCompare(b.unit.name, undefined, { numeric: true })
    })
  }

  // Ordered by the Manage screen's area rank (kindred#2076) — the board
  // must key off the SAME order staff set there (`LodgingAreasDrawer`'s
  // reorder), not off the area name. Areas tied on rank, including two
  // areas that both carry no rank (0), fall back to the name so the order
  // is always fully determined — never left depending on payload order.
  // The hue assignment below rides this same order; the owner has ruled the
  // resulting recolour on a reorder is expected and not to be protected
  // against (area colour carries no meaning staff read).
  const orderedKeys = [...buckets.keys()].sort((a, b) => {
    const left = buckets.get(a)
    const right = buckets.get(b)
    const leftOrder = left?.sortOrder ?? 0
    const rightOrder = right?.sortOrder ?? 0
    if (leftOrder !== rightOrder) return leftOrder - rightOrder
    return (left?.name ?? '').localeCompare(right?.name ?? '')
  })

  const areas: BoardArea[] = orderedKeys.map((key, index) => {
    const bucket = buckets.get(key)
    const slots = bucket?.slots ?? []
    return {
      key,
      name: bucket?.name ?? '',
      hue: AREA_HUES[index % AREA_HUES.length] ?? AREA_HUES[0],
      slots,
      partyCount: bucket?.partyKeys.size ?? 0,
      buildingCount: buildingsSpanned(
        slots.map((slot) => slot.unit),
        units
      ),
    }
  })

  return { areas, unplaced, offBoard }
}

/**
 * How many slot cards the board will draw — what the Board tab counts.
 *
 * Shares `indexPayload` with `buildBoard` so the tab cannot promise a number
 * of cards the board does not draw.
 */
export function countBoardSlots(parties: RosterPartyRow[], units: LodgingUnitRow[]): number {
  return indexPayload(parties, units).drawn.length
}
