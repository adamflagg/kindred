import type { ReactNode } from 'react'

import {
  KIT_FCHIP,
  KIT_FCHIP_WARN,
  KIT_FGRID_LABEL,
  KIT_FLABEL,
  KIT_TOOLBAR,
  KIT_TOOLBAR_LEAD,
  KIT_TOOLBAR_LEFT,
  KIT_TOOLBAR_RIGHT,
  KIT_TOOLBAR_STATUS,
} from './tokens'

/**
 * The one-row toolbar (design-language §5–6; kit CF.bar): the lead and filters on the left; the
 * status, search, actions and Download CSV on the right, pushed to the edge. ONE row that never
 * wraps: a page that cannot fit shortens its words, it does not grow a second line.
 */
export function Toolbar({
  lead,
  left,
  status,
  statusTitle,
  statusWarn = false,
  right,
  className,
}: {
  /** A count line that used to sit above the table ("13 lines open"). */
  readonly lead?: ReactNode
  readonly left?: ReactNode
  /** The result of the last action; it truncates, with the full words in its title. */
  readonly status?: string
  /** The status's full words, when the slot shows a short form (a refusal's long server sentence). */
  readonly statusTitle?: string
  /** The status is a refusal: amber ink, not muted. */
  readonly statusWarn?: boolean
  /** Search, actions, and Download CSV last. */
  readonly right?: ReactNode
  readonly className?: string
}) {
  return (
    <div
      data-testid="aid-toolbar"
      className={className ? `${KIT_TOOLBAR} ${className}` : KIT_TOOLBAR}
    >
      {(lead !== undefined || left !== undefined) && (
        <div className={KIT_TOOLBAR_LEFT}>
          {lead !== undefined && <ToolbarLead>{lead}</ToolbarLead>}
          {left}
        </div>
      )}
      {(Boolean(status) || right !== undefined) && (
        <div className={KIT_TOOLBAR_RIGHT}>
          {status && (
            <ToolbarStatus tone={statusWarn ? 'warn' : 'muted'} title={statusTitle ?? status}>
              {status}
            </ToolbarStatus>
          )}
          {right}
        </div>
      )}
    </div>
  )
}

/**
 * The toolbar's status words (the slot Toolbar draws), muted, amber when a refusal; truncates, words in its title.
 * `hold` says why the page is held: amber on two short lines, never cut (owner 2026-12-24, Season › Rules' jump bar).
 */
export type ToolbarStatusTone = 'muted' | 'warn' | 'okStrong' | 'warnStrong' | 'hold'

const STATUS_TONES: Record<ToolbarStatusTone, string> = {
  muted: KIT_TOOLBAR_STATUS,
  warn: KIT_TOOLBAR_STATUS.replace('text-muted-foreground', 'text-amber-700 dark:text-amber-400'),
  okStrong: KIT_TOOLBAR_STATUS.replace(
    'text-muted-foreground',
    'text-forest-700 dark:text-forest-300 font-semibold'
  ),
  warnStrong: KIT_TOOLBAR_STATUS.replace(
    'text-muted-foreground',
    'text-amber-700 dark:text-amber-300 font-semibold'
  ),
  hold: 'w-[84px] shrink-0 text-xs leading-[13px] whitespace-normal text-amber-700 dark:text-amber-400',
}

export function ToolbarStatus({
  children,
  title,
  tone = 'muted',
}: {
  readonly children: string
  readonly title?: string
  readonly tone?: ToolbarStatusTone
}) {
  return (
    <span className={STATUS_TONES[tone]} title={title ?? children}>
      {children}
    </span>
  )
}

/** The toolbar's lead count line; `sized` re-states 12.5/18 as Scenarios' lead does. */
export function ToolbarLead({
  children,
  title,
  variant = 'kit',
}: {
  readonly children: ReactNode
  readonly title?: string
  readonly variant?: 'kit' | 'sized'
}) {
  return (
    <span
      className={
        variant === 'sized' ? `${KIT_TOOLBAR_LEAD} text-[12.5px] leading-[18px]` : KIT_TOOLBAR_LEAD
      }
      title={title}
    >
      {children}
    </span>
  )
}

/** A filter's label in the toolbar (kit .cf-lab): 12.5px muted, beside its control. */
export function ToolbarLabel({
  text,
  children,
  plain = false,
  variant = 'kit',
  cuts = false,
}: {
  readonly text: string
  readonly children: ReactNode
  /**
   * A span, not a label: a label around a segmented well would name its first button ("Round") instead
   * of the choice's own words, since a label labels its first button.
   */
  readonly plain?: boolean
  /**
   * `split`: the label classes sit on the inner text span, the host a bare inline-flex span (GridFiltersBar, LedgerFamilies).
   * `field`: the same, with the dark field label (Pipeline Debug's filters; owner 2026-12-26).
   */
  readonly variant?: 'kit' | 'split' | 'field'
  /** `field` only: around a `fill` Picker with long choices, which is cut once the row has no room left, never before. */
  readonly cuts?: boolean
}) {
  if (variant !== 'kit') {
    return (
      <span
        className={
          cuts ? 'inline-flex min-w-0 items-center gap-1.5' : 'inline-flex items-center gap-1.5'
        }
      >
        <span className={variant === 'field' ? KIT_FGRID_LABEL : KIT_FLABEL}>{text}</span>
        {children}
      </span>
    )
  }
  const Host = plain ? 'span' : 'label'
  return (
    <Host className={`${KIT_FLABEL} inline-flex items-center gap-1.5`}>
      <span>{text}</span>
      {children}
    </Host>
  )
}

/**
 * A filter that came from a link, as a removable chip in the toolbar row (kit CF.fchip): one line,
 * the sentence that used to sit above the table in its title, ✕ to clear. Amber when it failed.
 */
export function FilterChip({
  title,
  warn = false,
  onClear,
  onLabelClick,
  children,
}: {
  readonly title: string
  readonly warn?: boolean
  readonly onClear: () => void
  /** The label becomes a button (a failed read's "Try Again"); ✕ still clears. */
  readonly onLabelClick?: (() => void) | undefined
  readonly children: string
}) {
  return (
    <span className={warn ? KIT_FCHIP_WARN : KIT_FCHIP} title={title}>
      {onLabelClick ? (
        <button type="button" className="cursor-pointer font-semibold" onClick={onLabelClick}>
          {children}
        </button>
      ) : (
        children
      )}
      <button
        type="button"
        aria-label={`Clear ${children}`}
        title="Show all"
        className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded-full text-xs"
        onClick={onClear}
      >
        ✕
      </button>
    </span>
  )
}
