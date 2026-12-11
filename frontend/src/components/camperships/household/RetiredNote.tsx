import type { ApiAidHouseholdCard } from '../../../types/api-types'
import { isRetired } from '../../../utils/retired'
import { ON_DARK_INK } from '../../../kit/kitStyles'
import { RetiredMark } from '../../../kit/RetiredMark'

type Adult = NonNullable<ApiAidHouseholdCard['adults_by_role']>[number]

/**
 * A household's PERSON-RETIRE marks (owner ruling OD-08 = a, "the mix"; design language rule 26), read only: the
 * household's own mark when CampMinder no longer returns it, else one per adult CampMinder no longer returns, each
 * after the adult's name (the mark's words say nothing of whom). A retired household's adults are not marked again:
 * the household's mark already says it. Draws nothing for a live household with live adults. `dark` on the band.
 */
export function RetiredNote({
  retiredAt,
  adults,
  dark = false,
  className = '',
}: {
  readonly retiredAt: string | null | undefined
  readonly adults?: readonly Adult[] | null | undefined
  readonly dark?: boolean
  readonly className?: string
}) {
  if (isRetired(retiredAt)) {
    return (
      <div className={className}>
        <RetiredMark retiredAt={retiredAt} dark={dark} />
      </div>
    )
  }
  const retired = (adults ?? []).filter((adult) => isRetired(adult.retired_at))
  if (retired.length === 0) return null
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${className}`}>
      {retired.map((adult) => (
        <span key={adult.cm_id} className="inline-flex min-w-0 items-center gap-1.5">
          <span className={dark ? ON_DARK_INK : undefined}>{adult.name}</span>
          <RetiredMark retiredAt={adult.retired_at} dark={dark} />
        </span>
      ))}
    </div>
  )
}
