import type { ReactNode } from 'react'

import { HOUSEHOLD_CHIP, ID_CHIP, PILL, STRIP_BADGE_CLOSED, type PillTone } from './kitStyles'

/**
 * A chip (design-language §11): one line, always. In a narrow column it truncates, and `title`
 * carries the full words (owner 10-09: "needs to be one line").
 */
export function StatusPill({
  tone,
  children,
  title,
  className,
}: {
  tone: PillTone
  children: ReactNode
  title?: string | undefined
  /** Placement only (margin, flex-none): never a look. */
  className?: string | undefined
}) {
  const classes = [PILL[tone], title && 'cursor-help', className].filter(Boolean).join(' ')
  return (
    <span className={classes} title={title}>
      {children}
    </span>
  )
}

/**
 * A cancelled grant or request (§11 rev1): a muted stone ⊘ BEFORE the name, never a chip, so a long
 * name cannot push a chip off screen. The cancellation's words ride in the title.
 */
export function CancelMark({ title }: { title: string }) {
  return (
    <span className="mr-1 cursor-help text-stone-500 dark:text-stone-400" title={title}>
      ⊘
    </span>
  )
}

/** A matched CampMinder id, shown under the name it belongs to (D27; ids cost no column). */
export function IdChip({ id }: { id: number }) {
  return <span className={ID_CHIP}>{id}</span>
}

/** The page-relative index is unbounded server-side: the fourth household onward wears the neutral chip. */
function householdChipClass(index: number): string {
  return index === 1 || index === 2 || index === 3 ? HOUSEHOLD_CHIP[index] : HOUSEHOLD_CHIP.neutral
}

/** "1 · Johnson" (D32), whenever more than one household is on a page. */
export function HouseholdChip({ index, name }: { index: number; name: string }) {
  return (
    <span className={householdChipClass(index)}>
      {index} · {name}
    </span>
  )
}

/**
 * A closed season's count of its requests (CLOSED-SEASONS-DONE, owner ruling CSD-4; design-language "Closed
 * seasons"): every working count reads 0, and this one stone chip says the requests are still there. Not a link:
 * nothing about a closed season needs opening from the strip. The title (what closed means) comes from the caller.
 * null draws "—": the season's requests were never recorded.
 */
export function ClosedChip({
  count,
  title,
}: {
  readonly count: number | null
  readonly title: string
}) {
  return (
    <span data-testid="closed-chip" className={STRIP_BADGE_CLOSED} title={title}>
      Closed <i>{count ?? '—'}</i>
    </span>
  )
}
