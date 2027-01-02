import { ChevronDown, ChevronRight, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { Chip } from './Chip'
import { KIT_BODY, KIT_CARD_TITLE, LIST_STRIP } from './tokens'

/**
 * Disclosures. PROVISIONAL (kit capture 13): captured as-is from the pipeline debug
 * CollapsibleSection (section), the camper details panel (accent), the
 * sync tab (phase, rowEnd), the sweep panel (iconOnly) and the native details of the
 * drill-down drawer (plain); 'tells' is Pre-Check's folds. Tones and titles come in
 * as props; no module is imported.
 */

/** Owns its open state, as the debug CollapsibleSection does. */
export function DisclosureSection({
  title,
  defaultOpen = false,
  children,
}: {
  readonly title: string
  readonly defaultOpen?: boolean
  readonly children: ReactNode
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen)
  return (
    <div className="border-border border-t">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="text-muted-foreground hover:text-foreground flex w-full items-center gap-2 py-2 text-left text-sm font-medium"
      >
        {isOpen ? (
          <ChevronDown className="h-3.5 w-3.5" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" />
        )}
        {title}
      </button>
      {isOpen && <div className="pb-3">{children}</div>}
    </div>
  )
}

export type DisclosureButtonVariant = 'accent' | 'phase' | 'rowEnd' | 'iconOnly'

export function DisclosureButton({
  variant,
  open,
  onToggle,
  title,
  icon: Icon,
  note,
  mark,
  toneClass,
}: {
  readonly variant: DisclosureButtonVariant
  readonly open: boolean
  readonly onToggle: () => void
  /** All variants but 'iconOnly'. */
  readonly title?: ReactNode
  /** 'accent', 'phase', 'rowEnd'. */
  readonly icon?: LucideIcon
  /** 'accent': the badge, drawn whenever defined (0 shows). 'phase', 'rowEnd': printed as "(note)". */
  readonly note?: ReactNode
  /** 'rowEnd' only: a chip after the note, for something inside that should be seen while it is closed. */
  readonly mark?: ReactNode
  /** 'accent' only. */
  readonly toneClass?: string
}) {
  if (variant === 'accent') {
    return (
      <button
        onClick={onToggle}
        className={`flex w-full items-center justify-between rounded-xl p-2.5 transition-all duration-200 hover:scale-[1.01] ${toneClass ?? ''}`}
      >
        <div className="flex items-center gap-2">
          {Icon ? <Icon className="h-4 w-4" /> : null}
          <span className="text-xs font-bold tracking-wider uppercase">{title}</span>
          {note !== undefined && (
            <Chip shape="pill" tone="on-tint">
              {note}
            </Chip>
          )}
        </div>
        <ChevronDown
          className={`h-4 w-4 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>
    )
  }
  if (variant === 'phase') {
    return (
      <button
        onClick={onToggle}
        className="text-muted-foreground hover:text-foreground flex items-center gap-2 transition-colors"
      >
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? '' : '-rotate-90'}`} />
        {Icon ? <Icon className="h-4 w-4" /> : null}
        <span className="text-sm font-medium">{title}</span>
        <span className="text-muted-foreground/70 text-xs">({note})</span>
      </button>
    )
  }
  if (variant === 'rowEnd') {
    return (
      <button
        onClick={onToggle}
        className="text-muted-foreground hover:text-foreground flex w-full items-center gap-2 transition-colors"
      >
        {Icon ? <Icon className="h-4 w-4" /> : null}
        <span className="text-sm font-medium">{title}</span>
        <span className="text-muted-foreground/70 text-xs">({note})</span>
        {mark}
        <ChevronDown
          className={`ml-auto h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={onToggle}
      className="dark:text-muted-foreground dark:hover:text-foreground text-gray-500 hover:text-gray-700"
      aria-expanded={open}
      aria-label={open ? 'Collapse' : 'Expand'}
    >
      {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
    </button>
  )
}

export type DisclosureDetailsVariant = 'plain' | 'tells'

export function DisclosureDetails({
  variant,
  summary,
  note,
  count,
  open,
  children,
}: {
  readonly variant: DisclosureDetailsVariant
  /** 'plain': the summary's direct text. */
  readonly summary: ReactNode
  /** 'tells': small words after the summary. */
  readonly note?: ReactNode
  /** 'tells': the pill. */
  readonly count?: number
  readonly open?: boolean
  readonly children: ReactNode
}) {
  if (variant === 'plain') {
    return (
      <details open={open} className="bg-muted rounded-lg">
        <summary className="text-muted-foreground cursor-pointer px-4 py-3 text-xs font-medium tracking-wide uppercase">
          {summary}
        </summary>
        {children}
      </details>
    )
  }
  // `ListCard`'s look for a list that only tells: closed until asked for, with an arrow that says it opens.
  return (
    <details open={open} className="group border-border bg-card overflow-hidden rounded-xl border">
      <summary
        className={`${LIST_STRIP.plain.strip} ${KIT_BODY} ${KIT_CARD_TITLE} text-foreground flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 [&::-webkit-details-marker]:hidden`}
      >
        <ChevronRight className="text-muted-foreground h-4 w-4 flex-none group-open:rotate-90" />
        <span>{summary}</span>
        {note}
        <Chip shape="pill" tone={LIST_STRIP.plain.chip} className="ml-auto flex-none">
          {count}
        </Chip>
      </summary>
      <div className="divide-border border-border divide-y border-t">{children}</div>
    </details>
  )
}
