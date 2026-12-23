/**
 * Two weekend spaces trading everyone in them (kindred#3667): who moves, which spaces can be picked, and the roster
 * as the board draws it until the server answers.
 *
 * The server decides from its own rows (`api/services/lodging_swap_service.py`), and `spacesAfter` mirrors its rule:
 * a space is a unit and everything beneath it, only the two spaces change, and a party standing in both stays.
 */
import type { SwapChoice } from '../../kit/SwapDialog'
import type {
  LodgingUnitRow,
  RosterPartyRow,
  WeekendRoster,
  WriteInCoverRow,
} from '../../types/lodging'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import { occupancyClaim } from './adultCapacity'
import { occupiedCodes, placementUnitNamer, type BoardModel, type BoardSlot } from './boardLayout'
import { partyNoun } from './partyNoun'
import { effectiveSleeps } from './rosterAttention'
import { indexUnitsByCode, mapBuildingChain, representingCodes } from './unitLevel'
import { writeInDemand, writeInEntries, writeInOccupantLabel } from './writeIn'

/** The weekend as the board holds it. */
export interface SwapWeekend {
  parties: RosterPartyRow[]
  units: LodgingUnitRow[]
  sessionType: string
}

/** The buildings a unit is part of, nearest first. */
function buildingsAbove(unit: LodgingUnitRow, units: LodgingUnitRow[]): LodgingUnitRow[] {
  return mapBuildingChain(unit, indexUnitsByCode(units)).slice(1)
}

/** The rows recorded on this very unit. */
function ownWriteIns(unit: LodgingUnitRow): WriteInCoverRow[] {
  return (unit.write_ins ?? []).filter((cover) => cover.unit_code === unit.code)
}

/** Every row recorded in the space, one beneath an unsized row included: its card does not draw that one. */
function writeInsWithin(space: LodgingUnitRow, units: LodgingUnitRow[]): WriteInCoverRow[] {
  const byCode = indexUnitsByCode(units)
  return units
    .filter((unit) => mapBuildingChain(unit, byCode).some(({ code }) => code === space.code))
    .flatMap(ownWriteIns)
}

/** For two spaces, a placement's units once they have traded, or null when it does not change. */
function spacesAfter(
  a: LodgingUnitRow,
  b: LodgingUnitRow,
  units: LodgingUnitRow[]
): (codes: readonly string[]) => string[] | null {
  const byCode = indexUnitsByCode(units)
  const above = new Set(
    [...buildingsAbove(a, units), ...buildingsAbove(b, units)].map(({ code }) => code)
  )
  // A building above a swapped space stands for its rooms, so the swapped one can be told from the rest.
  const tellable = new Set([...byCode.keys()].filter((code) => !above.has(code)))
  const otherSide = (code: string): string | null => {
    const unit = byCode.get(code)
    const chain = unit === undefined ? [] : mapBuildingChain(unit, byCode).map((link) => link.code)
    if (chain.includes(a.code)) return b.code
    return chain.includes(b.code) ? a.code : null
  }
  return (codes) => {
    const rooms = codes.flatMap((code) => {
      const unit = byCode.get(code)
      return unit === undefined ? [] : representingCodes(unit, units, tellable)
    })
    const sides = new Set(rooms.map(otherSide).filter((side) => side !== null))
    if (sides.size !== 1) return null
    return [...new Set(rooms.map((room) => otherSide(room) ?? room))]
  }
}

/** People in the weekend's own count: a write-in is one family, or on an adult weekend the guests recorded for it. */
function headcount(partyCount: number, writeIns: WriteInCoverRow[], sessionType: string): number {
  if (!isAdultSessionType(sessionType)) return partyCount + writeIns.length
  return partyCount + writeInDemand(null, writeIns, true).sized
}

export interface SwapMovers {
  /** Out of the space the swap started from. */
  leaving: number
  /** Into it, out of the picked one. */
  arriving: number
}

/** How many families or guests each side sends. Somebody standing in both spaces does not move. */
export function swapMovers(
  { parties, units, sessionType }: SwapWeekend,
  sourceCode: string,
  targetCode: string
): SwapMovers {
  const byCode = indexUnitsByCode(units)
  const source = byCode.get(sourceCode)
  const target = byCode.get(targetCode)
  if (source === undefined || target === undefined) return { leaving: 0, arriving: 0 }
  const after = spacesAfter(source, target, units)
  let leaving = 0
  let arriving = 0
  for (const party of parties) {
    const codes = after(occupiedCodes(party))
    if (codes === null) continue
    if (codes.includes(target.code)) leaving += 1
    else arriving += 1
  }
  return {
    leaving: headcount(leaving, writeInsWithin(source, units), sessionType),
    arriving: headcount(arriving, writeInsWithin(target, units), sessionType),
  }
}

/** The roster with everyone in the two spaces traded, for the board to draw while the save is on its way. */
export function applySwap(roster: WeekendRoster, aCode: string, bCode: string): WeekendRoster {
  const units = roster.units ?? []
  const byCode = indexUnitsByCode(units)
  const a = byCode.get(aCode)
  const b = byCode.get(bCode)
  if (a === undefined || b === undefined) return roster

  const after = spacesAfter(a, b, units)
  const nameOf = placementUnitNamer(units)
  const parties = (roster.parties ?? []).map((party) => {
    const codes = after(occupiedCodes(party))
    if (codes === null) return party
    const merged = codes.length > 1
    return {
      ...party,
      unit_code: merged ? '' : (codes[0] ?? ''),
      unit_name: nameOf(codes),
      unit_codes: codes,
      is_merged_slot: merged,
    }
  })

  const landOn = (unit: LodgingUnitRow, covers: WriteInCoverRow[]): WriteInCoverRow[] =>
    covers.map((cover) => ({
      ...cover,
      unit_id: unit.unit_id,
      unit_code: unit.code,
      unit_name: unit.name,
      relation: 'own',
      unit_sleeps: effectiveSleeps(unit, units),
    }))
  const landed = new Map([
    [a.code, landOn(a, writeInsWithin(b, units))],
    [b.code, landOn(b, writeInsWithin(a, units))],
  ])
  const within = (unit: LodgingUnitRow): boolean =>
    mapBuildingChain(unit, byCode).some(({ code }) => landed.has(code))
  const nextUnits = units.map((unit) =>
    within(unit) ? { ...unit, write_ins: landed.get(unit.code) ?? [] } : unit
  )
  return { ...roster, parties, units: nextUnits }
}

/** Somebody the card shows is in this space itself, not only written in for the building around it. */
export function hasSomebodyToSwap(slot: BoardSlot): boolean {
  if (slot.parties.length > 0) return true
  return (slot.unit.write_ins ?? []).some((cover) => cover.relation !== 'ancestor')
}

/**
 * Who is written in for a whole building around this space, or null. That row covers the building's other rooms too,
 * so the server refuses to swap one of them on its own.
 */
export function wholeBuildingHold(
  unit: LodgingUnitRow,
  units: LodgingUnitRow[]
): { occupant: string; building: string } | null {
  for (const building of buildingsAbove(unit, units)) {
    const held = writeInEntries(building).find((entry) => entry.source.isOwn)
    if (held !== undefined) {
      return { occupant: writeInOccupantLabel(held.occupant), building: building.name }
    }
  }
  return null
}

/**
 * This swap may not send `from`'s people into `into`. Too small is not a reason: a drag allows it and the board
 * flags it.
 */
function refusesArrivals(
  from: LodgingUnitRow,
  into: LodgingUnitRow,
  arriving: number,
  units: LodgingUnitRow[]
): boolean {
  if (arriving === 0) return false
  // Retired: the board draws it only while somebody is still in it.
  if (into.is_active === false) return true
  // `buildBoard` hides a staff cabin that holds only write-ins, so the person would leave the board.
  return into.inventory_class === 'staff_default' && writeInsWithin(from, units).length > 0
}

/** What the space holds, by the rule its card is judged on. Left out when nobody has measured it. */
function roomFor(unit: LodgingUnitRow, units: LodgingUnitRow[], sessionType: string): string[] {
  const beds = effectiveSleeps(unit, units)
  const claim = occupancyClaim(unit, beds, isAdultSessionType(sessionType))
  if (claim.kind === 'guests') return [`up to ${String(claim.limit)}`]
  if (beds === null) return []
  if (claim.kind === 'beds') return [`sleeps ${String(beds)}`]
  return [`${String(beds)} bed${beds === 1 ? '' : 's'}`]
}

/** Every space `source` can trade with, in the order the board draws them. */
export function swapChoices({
  source,
  board,
  ...weekend
}: SwapWeekend & { source: LodgingUnitRow; board: BoardModel }): SwapChoice[] {
  const { units, sessionType } = weekend
  if (wholeBuildingHold(source, units) !== null) return []
  return board.areas.flatMap((area) =>
    area.slots
      .filter(({ unit }) => {
        if (unit.code === source.code || wholeBuildingHold(unit, units) !== null) return false
        const { leaving, arriving } = swapMovers(weekend, source.code, unit.code)
        return (
          leaving + arriving > 0 &&
          !refusesArrivals(source, unit, leaving, units) &&
          !refusesArrivals(unit, source, arriving, units)
        )
      })
      .map(({ unit, parties }) => {
        const count = headcount(parties.length, writeInsWithin(unit, units), sessionType)
        const inIt = count === 0 ? 'empty' : `${String(count)} ${partyNoun(sessionType, count)}`
        return {
          id: unit.unit_id,
          name: unit.name,
          headcount: [inIt, ...roomFor(unit, units, sessionType)].join(' · '),
          group: area.name,
        }
      })
  )
}
