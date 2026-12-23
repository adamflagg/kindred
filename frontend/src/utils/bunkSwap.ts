/**
 * Pure helpers for the bunk-swap action (#1546).
 *
 * `isEligibleSwapTarget` gates which bunks can appear in the swap picker;
 * `swapMoves` lists who goes where, which the board saves in one request.
 */
import type { CamperMove } from '../hooks/session/useCamperMovement'
import type { BunkWithCampers } from '../types/app-types'
import { getBunkType } from './bunkNaming'

/**
 * True when `candidate` is a valid target to swap with `source`. Filters:
 *   - candidate is not the source itself,
 *   - candidate is not the "Removed cabin" placeholder (a bunk dropped from
 *     this session's plan but still referenced by stranded assignments),
 *   - neither side is an AG bunk (AG sessions use sub-bunking),
 *   - same gender on both sides (cross-gender swap is a hard block, not a
 *     warning).
 */
export function isEligibleSwapTarget(source: BunkWithCampers, candidate: BunkWithCampers): boolean {
  if (candidate.id === source.id) return false
  if (candidate.name === 'Removed cabin') return false
  if (getBunkType(source.name) === 'AG') return false
  if (getBunkType(candidate.name) === 'AG') return false
  return candidate.gender === source.gender
}

/**
 * The moves that swap two bunks' entire rosters: everyone in A to B, and
 * everyone in B to A.
 *
 * Lock-group invariant: lock groups are guaranteed to live entirely within
 * a single bunk (the solver and DnD path both enforce this). Swapping
 * bunkA ↔ bunkB therefore relocates whole lock groups together — group
 * members in bunkA all move to bunkB and vice versa — without any
 * group-aware logic here. This relies on the upstream invariant; if a
 * group ever ends up split across two unrelated bunks, that's a separate
 * bug to fix at the source, not here.
 */
export function swapMoves(bunkA: BunkWithCampers, bunkB: BunkWithCampers): CamperMove[] {
  return [
    ...bunkA.campers.map((c) => ({ camperId: c.id, bunkId: bunkB.id })),
    ...bunkB.campers.map((c) => ({ camperId: c.id, bunkId: bunkA.id })),
  ]
}
