/**
 * The two label arrangements C1 captured that are not the app's label yet (provisional): a caption that stacks its field
 * in a column, and the Sandbox's ruled key and value row. Every other label is KIT_FIELD_LABEL (`tokens.ts`; owner
 * 2026-12-23, #3799). Placement stays at the call site, appended after the look.
 */

export type CaptionLook = 'column' | 'kv'

export const KIT_CAPTION_LOOKS: Readonly<Record<CaptionLook, string>> = {
  column: 'flex flex-col gap-[3px] text-xs font-medium',
  kv: 'flex min-h-7 items-center gap-2.5 border-b border-b-[color-mix(in_oklab,var(--color-border)_75%,var(--color-card))] py-0.5 text-[13px] last:border-b-0 dark:border-b-[color-mix(in_oklab,var(--color-border)_80%,var(--color-card))]',
}

/** A form section heading. `first:` clears the rule above the opening section, so the string stays whole. */
export const KIT_FORM_SECTION =
  'border-border/60 text-muted-foreground mt-1 border-t pt-3 text-xs font-semibold tracking-wide uppercase first:mt-0 first:border-t-0 first:pt-0 sm:col-span-2'
