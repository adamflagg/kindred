/**
 * Which room of a building drawn as one card an occupant is in: a small line
 * above the name, the same on a family's card, an adult guest's and a
 * write-in's (kindred#2458, owner ruling 2026-12-23: "Yes, a line above the
 * name"). `LodgingUnitCard` decides who gets one.
 *
 * It wraps rather than truncating, as every lodging name does: the room is at
 * the END of the string, so an ellipsis would cut the part that matters.
 */
import { DoorOpen } from 'lucide-react'

export function OccupantRooms({ rooms }: { rooms: string }) {
  if (rooms === '') return null
  return (
    <span
      data-testid="occupant-rooms"
      className="text-forest-700 dark:text-forest-300 flex items-start gap-1 text-[11px] leading-tight font-semibold"
    >
      <DoorOpen className="mt-px h-3 w-3 flex-shrink-0" />
      <span className="min-w-0">{rooms}</span>
    </span>
  )
}
