import type { ReactNode } from 'react'

/** What follows the pointer in a drag that joins two things: its name, and what a drop here would do. */
export function DragTag({
  title,
  over = false,
  children,
}: {
  readonly title: string
  /** The pointer is on something that takes it. */
  readonly over?: boolean
  readonly children: ReactNode
}) {
  return (
    <div
      className={`bg-card shadow-lodge-lg pointer-events-none flex w-max max-w-[300px] min-w-[190px] flex-col gap-px rounded-[11px] border-2 px-[11px] py-[7px] text-[13px] leading-[18px] ${
        over ? 'border-forest-500 dark:border-forest-400' : 'border-amber-400 dark:border-amber-600'
      }`}
    >
      <span className="text-foreground font-bold">{title}</span>
      <span className="text-muted-foreground text-[11.5px] leading-4 font-medium">{children}</span>
    </div>
  )
}
