import { useMemo } from 'react'

import { SwapDialog } from '../../kit/SwapDialog'
import type { LodgingUnitRow } from '../../types/lodging'
import type { BoardModel } from './boardLayout'
import { swapChoices, wholeBuildingHold, type SwapWeekend } from './spaceSwap'

interface SpaceSwapModalProps extends SwapWeekend {
  source: LodgingUnitRow
  board: BoardModel
  onCancel: () => void
  onConfirm: (target: LodgingUnitRow) => void
}

/** The kit's swap dialog, filled with the spaces `source` may trade with. */
export function SpaceSwapModal({
  source,
  board,
  parties,
  units,
  sessionType,
  onCancel,
  onConfirm,
}: SpaceSwapModalProps) {
  const choices = useMemo(
    () => swapChoices({ source, board, parties, units, sessionType }),
    [source, board, parties, units, sessionType]
  )
  const hold = wholeBuildingHold(source, units)

  return (
    <SwapDialog
      sourceName={source.name}
      choices={choices}
      emptyText={
        hold === null
          ? 'No other space to swap with'
          : `${hold.occupant} is written in for all of ${hold.building}, so one of its rooms can't swap on its own.`
      }
      long
      onCancel={onCancel}
      onConfirm={(id) => {
        const target = units.find((unit) => unit.unit_id === id)
        if (target !== undefined) onConfirm(target)
      }}
    />
  )
}
