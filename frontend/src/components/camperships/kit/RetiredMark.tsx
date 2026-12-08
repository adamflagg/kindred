import { isRetired } from '../../../utils/retired'
import { RETIRED_PILL, RETIRED_PILL_DARK } from './kitStyles'
import { retiredMarkWords } from './words'

/**
 * The mark on a record CampMinder no longer returns (PERSON-RETIRE, owner ruling OD-08 = a, "the mix"; design
 * language rule 26). It goes where staff READ what happened: a detail page, a history row, a past-season list. Where
 * staff CHOOSE (pickers, search) the record is hidden instead (`liveOnly`, `utils/retired.ts`), so this mark never
 * sits in a picker. One chip, one line, truncating with its full words in the title (§6, §8); `dark` on a dark hero.
 * A live record (`''`, null, missing) draws nothing, so a caller renders it unconditionally.
 */
export function RetiredMark({
  retiredAt,
  dark = false,
}: {
  readonly retiredAt: string | null | undefined
  readonly dark?: boolean
}) {
  if (!isRetired(retiredAt)) return null
  const words = retiredMarkWords(retiredAt ?? '')
  return (
    <span
      data-testid="retired-mark"
      className={dark ? RETIRED_PILL_DARK : RETIRED_PILL}
      title={`${words}. The dashboard keeps the record for history. If CampMinder sends it again, it comes back on its own the next time the dashboard reads that season from CampMinder.`}
    >
      {words}
    </span>
  )
}
