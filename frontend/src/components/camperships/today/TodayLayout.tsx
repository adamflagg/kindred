import type { ReactNode } from 'react'

/**
 * Spec §3.3: the heading in its own grid row, so the first table and the right column start level (owner feedback).
 * The list keeps 772px, its fixed columns (608px) and 164px of Next up, enough to name a family; the right column
 * gives way for it, and under 1160px, where both no longer fit, it stands under the list.
 */
const SIDE_BY_SIDE = 'min-[1160px]:grid-cols-[minmax(772px,1fr)_minmax(0,340px)]'

export function TodayLayout({
  head,
  left,
  right,
}: {
  head: ReactNode
  left: ReactNode
  right: ReactNode | null
}) {
  if (right === null)
    return (
      <div className="space-y-2.5">
        {head}
        {left}
      </div>
    )
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)] items-start gap-x-3 ${SIDE_BY_SIDE}`}>
      <div className="mb-1.5">{head}</div>
      <div className="max-[1160px]:hidden" />
      <div data-testid="today-left" className="flex min-w-0 flex-col gap-2.5">
        {left}
      </div>
      <div className="flex min-w-0 flex-col gap-2.5 max-[1160px]:mt-2.5">{right}</div>
    </div>
  )
}
