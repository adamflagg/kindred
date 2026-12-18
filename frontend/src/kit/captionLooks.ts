/**
 * Every field caption face in the app, captured as data (C1, provisional). One key per distinct look; each is the
 * class string its call sites write, copied verbatim minus placement (margins, w-*, col-span-*: those stay at the
 * call site, appended after the look). Missing dark: partners are kept. Do not tidy; C2 merges the looks.
 */

export type CaptionLook =
  | 'stack'
  | 'stackPlain'
  | 'stackBold'
  | 'stackXs'
  | 'stackIcon'
  | 'inline'
  | 'compact'
  | 'muted'
  | 'upper'
  | 'column'
  | 'lodging'
  | 'reason'
  | 'set'
  | 'kv'

export const KIT_CAPTION_LOOKS: Readonly<Record<CaptionLook, string>> = {
  stack: 'text-foreground block text-sm font-medium',
  stackPlain: 'block text-sm font-medium',
  stackBold: 'block text-sm font-semibold',
  stackXs: 'block text-xs font-medium',
  stackIcon: 'text-foreground flex items-center gap-2 text-sm font-medium',
  inline: 'text-sm font-medium',
  compact: 'text-xs font-medium',
  muted: 'text-muted-foreground text-xs font-medium',
  upper: 'text-xs font-medium tracking-wide text-gray-600 uppercase',
  column: 'flex flex-col gap-[3px] text-xs font-medium',
  lodging: 'text-muted-foreground block text-xs font-medium',
  reason: 'inline-flex items-center gap-2 text-[12.5px] font-semibold whitespace-nowrap',
  set: 'text-foreground inline-flex items-center gap-1 text-[13px] font-semibold whitespace-nowrap',
  kv: 'flex min-h-7 items-center gap-2.5 border-b border-b-[color-mix(in_oklab,var(--color-border)_75%,var(--color-card))] py-0.5 text-[13px] last:border-b-0 dark:border-b-[color-mix(in_oklab,var(--color-border)_80%,var(--color-card))]',
}

/** A form section heading. `first:` clears the rule above the opening section, so the string stays whole. */
export const KIT_FORM_SECTION =
  'border-border/60 text-muted-foreground mt-1 border-t pt-3 text-xs font-semibold tracking-wide uppercase first:mt-0 first:border-t-0 first:pt-0 sm:col-span-2'
