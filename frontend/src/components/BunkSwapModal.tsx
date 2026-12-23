import { useMemo } from 'react'
import type { BunkWithCampers } from '../types/app-types'
import { isEligibleSwapTarget } from '../utils/bunkSwap'
import { extractSortKey } from '../utils/bunkNaming'
import { SwapDialog } from '../kit/SwapDialog'

interface BunkSwapModalProps {
  source: BunkWithCampers
  allBunks: BunkWithCampers[]
  onCancel: () => void
  onConfirm: (target: BunkWithCampers) => void
}

/** The kit's swap dialog, filled with the bunks `source` may trade with. */
export default function BunkSwapModal({
  source,
  allBunks,
  onCancel,
  onConfirm,
}: BunkSwapModalProps) {
  // Filter to eligible candidates and sort the same way the bunks-view
  // sidebar does (Alpha/Beta first, then numeric ascending).
  const candidates = useMemo(() => {
    return allBunks
      .filter((b) => isEligibleSwapTarget(source, b))
      .sort((a, b) => {
        const aKey = extractSortKey(a.name)
        const bKey = extractSortKey(b.name)
        if (aKey.primary !== bKey.primary) return aKey.primary - bKey.primary
        return aKey.secondary.localeCompare(bKey.secondary)
      })
  }, [source, allBunks])

  return (
    <SwapDialog
      sourceName={source.name}
      choices={candidates.map((b) => ({
        id: b.id,
        name: b.name,
        headcount: `${b.campers.length} campers`,
      }))}
      emptyText="No eligible bunks in this session"
      onCancel={onCancel}
      onConfirm={(id) => {
        const target = candidates.find((b) => b.id === id)
        if (target) onConfirm(target)
      }}
    />
  )
}
