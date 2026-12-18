/**
 * The four verdicts' colour, in one place.
 *
 * `classify_push` emits `add | match | conflict | remove` for write-ins
 * (kindred#2477) and `compare_placements` emits the same four words for
 * placements (kindred#2478 §5). Two screens now render them, and the ruling
 * that made them share a vocabulary is undone the moment they stop sharing a
 * palette — an amber conflict on one screen and a red one on the other reads
 * as two different kinds of answer.
 *
 * The values are the board's existing semantic classes, moved here verbatim
 * from `PushWriteInsModal`'s `TILE_META`: `unitBadges.ts`'s amber conflict
 * chip and `CamperDetail.tsx`'s amber panel are where they came from
 * originally. This introduces no colour and no token; it only stops the
 * second consumer from copying the first.
 */
import type { ChipTone } from '../../kit/chipLooks'

export type Verdict = 'add' | 'match' | 'conflict' | 'remove'

export const VERDICT_TONE: Record<Verdict, string> = {
  add: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-200',
  match: 'border-border bg-muted/40 text-muted-foreground',
  conflict:
    'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200',
  remove:
    'border-red-200 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200',
}

/**
 * The same four verdicts as `VERDICT_TONE`, as kit `ChipTone` keys, for the chips that name a verdict
 * (the tiles keep reading `VERDICT_TONE`). `building.cls` on the compare modal also reads `match` for
 * both-unassigned, so it is keyed by `Verdict`.
 */
export const VERDICT_CHIP_TONE: Record<Verdict, ChipTone> = {
  add: 'emerald-50.emerald-900.b-emerald-200.d-emerald-900_20.emerald-200',
  match: 'muted_40.muted-foreground.b-border.nodark',
  conflict: 'amber-50.amber-900.b-amber-200.d-amber-900_20.amber-200',
  remove: 'red-50.red-900.b-red-200.d-red-900_20.red-200',
}
