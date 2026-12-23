/**
 * The rooms staff can write somebody into from an adult weekend's Requests tab (kindred#2893).
 *
 * Read off `buildBoard`, so the board's rule is not restated here: a room is on this list exactly
 * when the board draws a card for it, and every card it draws takes a write-in. That includes a
 * full one. The board states how full a room is and never refuses, and so does this list.
 */
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { buildBoard, slotOccupancy } from './boardLayout'
import { capacitySentence } from './capacitySentence'

export interface WriteInRoom {
  unitId: string
  name: string
  /**
   * How full the board's Assign dialog says it is: "6 of 8 guest places free". The dialog goes on to
   * name the room's bed types (kindred#2858); this short list leaves them out.
   */
  fullness: string
}

export function writeInRooms(parties: RosterPartyRow[], units: LodgingUnitRow[]): WriteInRoom[] {
  return buildBoard(parties, units).areas.flatMap((area) =>
    area.slots.map((slot) => {
      const { occupants, spanWidth } = slotOccupancy(slot, units)
      return {
        unitId: slot.unit.unit_id,
        name: slot.unit.name,
        fullness: capacitySentence(slot.unit, units, occupants, spanWidth, true),
      }
    })
  )
}
