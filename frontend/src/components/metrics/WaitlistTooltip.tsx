import { formatCount } from '../../utils/numberFormat'
import { CursorCard } from '../../kit/CursorCard'
import type { WaitlistedPerson } from '../../hooks/useSessionAvailability'

interface WaitlistTooltipProps {
  isVisible: boolean
  position: { x: number; y: number }
  totalCount: number
  genderLabel: string // "girls", "boys", or "" for AG
  persons: WaitlistedPerson[]
  gradeSuffix?: string | undefined // e.g. "(4th)" for grade cells, undefined for WL pill
}

function gradeLabel(grade: number | null | undefined): string {
  if (grade == null) return ''
  if (grade === 2) return '2nd'
  if (grade === 3) return '3rd'
  return `${grade}th`
}

function abbreviateName(person: WaitlistedPerson): string {
  const first = person.preferred_name ?? person.first_name
  const lastInitial = person.last_name.charAt(0)
  return `${first} ${lastInitial}.`
}

export function WaitlistTooltip({
  isVisible,
  position,
  totalCount,
  genderLabel: gender,
  persons,
  gradeSuffix,
}: WaitlistTooltipProps) {
  if (!isVisible) return null

  const remaining = totalCount - persons.length
  const suffix = gradeSuffix ? ` ${gradeSuffix}` : ''
  const headerText = gender
    ? `${formatCount(totalCount)} ${gender} waitlisted${suffix}`
    : `${formatCount(totalCount)} waitlisted${suffix}`

  return (
    <CursorCard
      isVisible={isVisible}
      position={position}
      estimate={{ width: 240, height: 180 }}
      cursorGap={10}
    >
      <div className="text-foreground mb-2 border-b pb-1.5 text-xs font-bold">{headerText}</div>
      {persons.length > 0 ? (
        <>
          <div className="space-y-0.5 text-xs">
            {persons.map((person) => (
              <div key={person.person_id} className="flex items-baseline justify-between gap-2">
                <span>
                  <span className="text-muted-foreground font-semibold">#{person.position}</span>{' '}
                  {abbreviateName(person)}
                </span>
                {person.grade != null && (
                  <span className="text-muted-foreground text-[10px]">
                    {gradeLabel(person.grade)}
                  </span>
                )}
              </div>
            ))}
          </div>
          {remaining > 0 && (
            <div className="text-muted-foreground mt-2 border-t pt-1.5 text-center text-[10px]">
              + {formatCount(remaining)} more
            </div>
          )}
        </>
      ) : (
        <div className="text-muted-foreground text-[10px]">Click for details</div>
      )}
    </CursorCard>
  )
}
