import { ChevronDown } from 'lucide-react'
import type { ComponentPropsWithRef } from 'react'

import { KIT_PICKER } from './tokens'

/**
 * Today's hand-rolled button-and-popover pickers, as look parts. PROVISIONAL (kit capture 05):
 * every string is what a call site wore before capture, kept as-is. Open state, outside-click and
 * Escape handling, refs and keyboard logic stay in the module. New code uses Picker; C2 folds
 * these into it. No look adds a `type` attribute: the call site passes it where today's markup has it.
 */

const join = (...parts: ReadonlyArray<string | false | undefined>) =>
  parts.filter(Boolean).join(' ')

export type PopPickerLook = 'kit' | 'inline'

const BOXES: Record<PopPickerLook, string> = {
  kit: 'relative inline-flex flex-none',
  inline: 'relative',
}

const INLINE_BUTTON =
  'inline-flex items-center gap-1 rounded px-2 py-1 text-sm transition-colors hover:bg-muted hover:border-border border border-transparent w-full max-w-full justify-between'

const PANELS = {
  choices:
    'bg-card text-foreground border-border absolute top-[calc(100%+4px)] left-0 z-[70] flex w-max min-w-full flex-col rounded-[10px] border p-1 shadow-lg',
  dates:
    'bg-card text-foreground border-border absolute top-[calc(100%+4px)] left-0 z-[70] flex w-max flex-col rounded-[10px] border p-1.5 shadow-lg',
  inline: 'bg-popover border-border absolute z-[60] mt-1 w-48 rounded-md border shadow-lg',
} as const

const CHOICE_ROW =
  'hover:bg-muted relative flex cursor-pointer items-center gap-1.5 rounded-md py-1 pr-2.5 pl-[22px] text-left text-[12.5px] leading-[18px] whitespace-nowrap'

const ROWS = {
  choice: CHOICE_ROW,
  clear:
    'text-muted-foreground hover:bg-muted border-border mt-1 cursor-pointer rounded-md border-t px-2 py-1 text-left text-[12.5px]',
  inline: 'hover:bg-muted w-full px-3 py-2 text-left text-sm transition-colors',
} as const

/** The positioning box around button + panel. kit: relative inline-flex flex-none; inline: relative. */
export function PopPickerBox({
  look,
  ...div
}: Omit<ComponentPropsWithRef<'div'>, 'className'> & { readonly look: PopPickerLook }) {
  return <div {...div} className={BOXES[look]} />
}

/** The trigger. Every other button prop passes through as given. */
export function PopPickerButton({
  look,
  children,
  disabled,
  ...button
}: Omit<ComponentPropsWithRef<'button'>, 'className'> & { readonly look: PopPickerLook }) {
  if (look === 'kit') {
    return (
      <button {...button} {...(disabled === undefined ? {} : { disabled })} className={KIT_PICKER}>
        <span className="min-w-0 truncate">{children}</span>
        <ChevronDown className="text-muted-foreground h-3.5 w-3.5 flex-none" aria-hidden />
      </button>
    )
  }
  return (
    <button
      {...button}
      {...(disabled === undefined ? {} : { disabled })}
      className={join(INLINE_BUTTON, disabled === true && 'cursor-not-allowed opacity-50')}
    >
      <span className="whitespace-nowrap">{children}</span>
      <ChevronDown className="h-3 w-3" />
    </button>
  )
}

/** choices / dates: the two Camperships popovers; inline: the request-row card, which also draws its inner `py-1` div. */
export function PopPickerPanel({
  look,
  children,
  ...div
}: Omit<ComponentPropsWithRef<'div'>, 'className'> & {
  readonly look: 'choices' | 'dates' | 'inline'
}) {
  return (
    <div {...div} className={PANELS[look]}>
      {look === 'inline' ? <div className="py-1">{children}</div> : children}
    </div>
  )
}

/** choice: a picker option; clear: History's "Any date"; inline: the request-row option. */
export function PopPickerRow({
  look,
  picked,
  children,
  ...button
}: Omit<ComponentPropsWithRef<'button'>, 'className'> & {
  readonly look: 'choice' | 'clear' | 'inline'
  readonly picked?: boolean
}) {
  if (look === 'inline') {
    return (
      <button {...button} className={join(ROWS.inline, picked === true && 'bg-muted font-medium')}>
        <span className="whitespace-nowrap">{children}</span>
      </button>
    )
  }
  return (
    <button {...button} className={ROWS[look]}>
      {children}
    </button>
  )
}

/** The `field` look: a <label> row, the choice row plus cursor-default. */
export function PopPickerFieldRow(props: Omit<ComponentPropsWithRef<'label'>, 'className'>) {
  return <label {...props} className={`${CHOICE_ROW} cursor-default`} />
}
