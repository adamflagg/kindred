import type { ReactNode } from 'react'

import { ID_CHIP, PILL, type PillTone } from './kitStyles'

/**
 * A chip (design-language §11): one line, always. In a narrow column it truncates, and `title`
 * carries the full words (owner 10-09: "needs to be one line").
 */
export function StatusPill({
  tone,
  children,
  title,
}: {
  tone: PillTone
  children: ReactNode
  title?: string | undefined
}) {
  return (
    <span className={title ? `${PILL[tone]} cursor-help` : PILL[tone]} title={title}>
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
