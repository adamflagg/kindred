/**
 * Cancellation Velocity split by gender: the words for what the gender lines cannot show. On the Gender field's boys
 * and girls lines a camper with another or no answer has no line, so they are in the season's total and on neither.
 * The identity lines hold every answer, so their gap is 0. N comes from the server (`gender_history_gaps`), never
 * re-derived here.
 */

import type { DefinitionNote } from '../../kit/DefinitionNotes'
import type { GenderHistoryGap } from '../../types/velocity'
import { formatCount } from '../../utils/numberFormat'

const gapText = (unseen: number): string =>
  unseen === 1
    ? "1 cancellation this season is a camper with no boy/girl answer, so it's in the total but not in these lines."
    : `${formatCount(unseen)} cancellations this season are campers with no boy/girl answer, so they're in the total but not in these lines.`

/**
 * One numbered note per season with a gap above 0, numbered from `firstN`; a season is named unless it is the only one
 * and the one being viewed.
 */
export function historyGapNotes(
  gaps: readonly GenderHistoryGap[] | undefined,
  firstN: number,
  viewedYear: number
): DefinitionNote[] {
  const seasons = (gaps ?? []).filter((gap) => gap.unseen_count > 0)
  const named = seasons.some((gap) => gap.year !== viewedYear)
  return seasons.map((gap, i) => ({
    n: firstN + i,
    text: `${named ? `${gap.year}: ` : ''}${gapText(gap.unseen_count)}`,
  }))
}
