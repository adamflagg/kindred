/**
 * Who a guest is sharing with this weekend (kindred#2754), for the guest panel.
 *
 * "The cabin" is the CARD the board draws, found with the board's own resolver, so the list is the
 * people staff see on that card and carries its name:
 * - a combined house is one card, so everyone in the house shares it, whichever room they were put in;
 * - in a split house each room is its own card, and a guest put on the whole house is on all of them;
 * - a merged slot is several cards, so anyone on any of them shares it.
 *
 * Whatever plan the caller's roster is for (a scenario or the live one) is the plan this answers for.
 */
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import {
  boardPlacementNamer,
  cardCodeResolver,
  occupiedCodes,
  placementUnitNamer,
} from './boardLayout'
import { partyKey } from './partyKey'
import { indexUnitsByCode } from './unitLevel'
import { adultWriteInGuests, writeInEntries, writeInOccupantLabel } from './writeIn'

export interface CabinMates {
  /** The cabin, named as the board names it. */
  cabin: string
  /** Everyone else in it, by name. */
  guests: RosterPartyRow[]
  /**
   * The people staff wrote in. They sleep there too, but have no panel to open. Never the write-in's
   * note, which stays on the board.
   */
  writeIns: CabinWriteIn[]
  /** How many people that is, a write-in for three being three, as the board counts them. */
  people: number
}

export interface CabinWriteIn {
  name: string
  people: number
}

/**
 * Where a write-in is, as its panel says it: the room it was put in and the part of camp, worded as a guest's panel
 * words theirs. Not the card's name: a house drawn as one card would not say which room. `fallback` when the list
 * holds no such unit.
 */
export function cabinOnBoard(
  codes: readonly string[],
  fallback: string,
  units: LodgingUnitRow[]
): string {
  const room = placementUnitNamer(units)(codes) || fallback
  const area = units.find((unit) => codes.includes(unit.code))?.area_name ?? ''
  return area === '' ? room : `${room} · ${area}`
}

/** `null` for a guest with no cabin: there is nobody to share with. */
export function cabinMates(
  party: RosterPartyRow,
  parties: RosterPartyRow[],
  units: LodgingUnitRow[]
): CabinMates | null {
  const unitName = party.unit_name ?? ''
  if (unitName === '') return null

  const { cardCodesFor } = cardCodeResolver(units)
  // A code the board draws no card for stands for itself, so two guests on it still share it.
  const cardsOf = (row: RosterPartyRow): string[] =>
    occupiedCodes(row).flatMap((code) => {
      const cards = cardCodesFor(code)
      return cards.length > 0 ? cards : [code]
    })
  const cards = new Set(cardsOf(party))

  const self = partyKey(party)
  const guests = parties
    .filter((row) => partyKey(row) !== self && cardsOf(row).some((code) => cards.has(code)))
    .sort((a, b) => (a.display_name ?? '').localeCompare(b.display_name ?? ''))

  // Keyed, because one write-in over a whole house covers each of its rooms.
  const unitsByCode = indexUnitsByCode(units)
  const writeIns = new Map<string, CabinWriteIn>()
  for (const code of cards) {
    const unit = unitsByCode.get(code)
    if (unit === undefined) continue
    for (const entry of writeInEntries(unit)) {
      writeIns.set(entry.key, {
        name: writeInOccupantLabel(entry.occupant),
        people: adultWriteInGuests(entry.occupant.partySize),
      })
    }
  }

  return {
    cabin: boardPlacementNamer(units)(occupiedCodes(party)) || unitName,
    guests,
    writeIns: [...writeIns.values()],
    people: [...writeIns.values()].reduce((sum, entry) => sum + entry.people, guests.length),
  }
}
