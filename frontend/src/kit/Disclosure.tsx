import { ChevronDown, ChevronRight, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { Chip } from './Chip'

/**
 * Disclosures. PROVISIONAL (kit capture 13): captured as-is from the pipeline debug
 * CollapsibleSection (section), the camper details panel (accent), the geo detail lists (band),
 * the sync tab (phase, rowEnd), the sweep panel (iconOnly) and the native details of the
 * pre-validation modal and the drill-down drawer (danger, warn, plain). Tones and titles come in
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

export type DisclosureButtonVariant = 'accent' | 'band' | 'phase' | 'rowEnd' | 'iconOnly'

export function DisclosureButton({
  variant,
  open,
  onToggle,
  title,
  icon: Icon,
  note,
  toneClass,
}: {
  readonly variant: DisclosureButtonVariant
  readonly open: boolean
  readonly onToggle: () => void
  /** All variants but 'iconOnly'. */
  readonly title?: ReactNode
  /** 'accent', 'phase', 'rowEnd'. */
  readonly icon?: LucideIcon
  /** 'accent': the badge, drawn whenever defined (0 shows). 'band', 'phase', 'rowEnd': printed as "(note)". */
  readonly note?: ReactNode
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
  if (variant === 'band') {
    return (
      <button
        onClick={onToggle}
        className="bg-muted/40 hover:bg-muted/60 flex w-full items-center justify-between px-4 py-3 transition-colors"
      >
        <div className="flex items-center gap-2">
          {open ? (
            <ChevronDown className="text-muted-foreground h-4 w-4" />
          ) : (
            <ChevronRight className="text-muted-foreground h-4 w-4" />
          )}
          <span className="text-foreground font-semibold">{title}</span>
          <span className="text-muted-foreground text-sm">({note})</span>
        </div>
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

export type DisclosureDetailsVariant = 'danger' | 'warn' | 'plain'

export function DisclosureDetails({
  variant,
  summary,
  count,
  open,
  children,
}: {
  readonly variant: DisclosureDetailsVariant
  /** 'danger', 'warn': wrapped in a bare span before the pill. 'plain': the summary's direct text. */
  readonly summary: ReactNode
  /** 'danger', 'warn': the pill. */
  readonly count?: number
  readonly open?: boolean
  readonly children: ReactNode
}) {
  if (variant === 'plain') {
    return (
      <details open={open} className="rounded-lg bg-gray-50">
        <summary className="cursor-pointer px-4 py-3 text-xs font-medium tracking-wide text-gray-500 uppercase">
          {summary}
        </summary>
        {children}
      </details>
    )
  }
  // The red and amber cards stay pale in dark mode, so their text keeps the light theme's dark ink there.
  if (variant === 'danger') {
    return (
      <details
        open={open}
        className="dark:text-forest-900 rounded-lg border border-red-200 bg-red-50 p-3"
      >
        <summary className="flex cursor-pointer list-none items-center justify-between font-semibold text-red-900 [&::-webkit-details-marker]:hidden">
          <span>{summary}</span>
          <Chip shape="pill" tone="red-on-light">
            {count}
          </Chip>
        </summary>
        {children}
      </details>
    )
  }
  return (
    <details
      open={open}
      className="dark:text-forest-900 rounded-lg border border-amber-200 bg-amber-50 p-3"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between font-semibold text-amber-900 [&::-webkit-details-marker]:hidden">
        <span>{summary}</span>
        <Chip shape="pill" tone="amber-on-light">
          {count}
        </Chip>
      </summary>
      {children}
    </details>
  )
}
