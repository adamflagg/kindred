import type { ComponentPropsWithRef, ReactNode } from 'react'

/**
 * Today's type-ahead panels and search-and-pick lists, as look parts. PROVISIONAL (kit capture 05):
 * every string is what a call site wore before capture, kept as-is. Logic (filtering, portal,
 * positioning, keyboard) stays in the module. New code uses Picker; C2 folds these into it.
 */

const join = (...parts: ReadonlyArray<string | false | undefined>) =>
  parts.filter(Boolean).join(' ')

const PANEL = 'bg-background fixed z-50 flex w-[260px] flex-col rounded-lg border shadow-lg'
const PANEL_LIFT =
  'bg-background fixed z-50 w-[260px] -translate-y-full rounded-lg border shadow-lg'
const INPUT = 'w-full rounded-t-lg border-b px-3 py-2 text-sm outline-none'
const LIST = 'max-h-48 overflow-y-auto'
const EMPTY = 'text-muted-foreground px-3 py-2 text-sm'
const ROW = 'hover:bg-muted w-full px-3 py-1.5 text-left text-sm'
const ROW_SWATCH = 'hover:bg-muted flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm'
const SWATCH = 'h-2.5 w-2.5 flex-shrink-0 rounded-full'

const RESULTS = 'border-border bg-card shadow-lodge mt-2 max-h-40 overflow-y-auto rounded-xl border'
const RESULTS_EMPTY = 'text-muted-foreground p-3 text-sm'
const RESULTS_ROW =
  'hover:bg-muted/50 w-full px-4 py-2.5 text-left text-sm transition-colors first:rounded-t-xl last:rounded-b-xl'
const RESULTS_ROW_PICKED = 'bg-primary/10 text-primary'

const DROP = 'card-lodge shadow-lodge-lg absolute right-0 z-50 mt-1 w-80 p-1'
const DROP_ROW = 'w-full rounded-md px-2 py-1.5 text-left text-sm'
const DROP_ROW_ACTIVE = 'bg-muted/60'

const PICK_LIST = 'max-h-48 space-y-1 overflow-y-auto'
const PICK_ROW =
  'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors'
const PICK_ROW_PICKED = 'bg-forest-100 dark:bg-forest-800/40 ring-forest-500 ring-2'
const PICK_ROW_IDLE = 'hover:bg-muted/50'

export function SearchPanel({
  look = 'drop',
  ...div
}: Omit<ComponentPropsWithRef<'div'>, 'className'> & {
  /** 'drop' opens below its trigger; 'lift' sits above it (-translate-y-full). Default 'drop'. */
  readonly look?: 'drop' | 'lift'
}) {
  return <div {...div} className={look === 'lift' ? PANEL_LIFT : PANEL} />
}

export function SearchPanelInput(props: Omit<ComponentPropsWithRef<'input'>, 'className'>) {
  return <input {...props} className={INPUT} />
}

export function SearchPanelList(props: Omit<ComponentPropsWithRef<'div'>, 'className' | 'role'>) {
  return <div {...props} role="listbox" className={LIST} />
}

export function SearchPanelEmpty({ children }: { readonly children: ReactNode }) {
  return <p className={EMPTY}>{children}</p>
}

export function SearchPanelRow({
  swatch,
  children,
  ...button
}: Omit<ComponentPropsWithRef<'button'>, 'className' | 'type' | 'role'> & {
  /** A CSS colour: draws the friend-group dot first and lays the row out in a row. */
  readonly swatch?: string
}) {
  return (
    <button
      {...button}
      type="button"
      role="option"
      aria-selected={false}
      className={swatch === undefined ? ROW : ROW_SWATCH}
    >
      {swatch !== undefined && (
        <span aria-hidden="true" className={SWATCH} style={{ backgroundColor: swatch }} />
      )}
      {children}
    </button>
  )
}

export function SearchResults({ children }: { readonly children: ReactNode }) {
  return <div className={RESULTS}>{children}</div>
}

export function SearchResultsEmpty({ children }: { readonly children: ReactNode }) {
  return <div className={RESULTS_EMPTY}>{children}</div>
}

/** No `type` attribute, as today. */
export function SearchResultsRow({
  picked,
  ...button
}: Omit<ComponentPropsWithRef<'button'>, 'className' | 'type'> & {
  readonly picked?: boolean
}) {
  return <button {...button} className={join(RESULTS_ROW, picked && RESULTS_ROW_PICKED)} />
}

/** JumpBox's results: a <ul> card under the box. */
export function SearchDrop({ children }: { readonly children: ReactNode }) {
  return <ul className={DROP}>{children}</ul>
}

/** Renders <li><button type="button">; props go to the button. */
export function SearchDropRow({
  active,
  ...button
}: Omit<ComponentPropsWithRef<'button'>, 'className' | 'type'> & {
  readonly active?: boolean
}) {
  return (
    <li>
      <button {...button} type="button" className={join(DROP_ROW, active && DROP_ROW_ACTIVE)} />
    </li>
  )
}

/** The geo dialogs' search-and-pick results. */
export function SearchPickList({ children }: { readonly children: ReactNode }) {
  return <div className={PICK_LIST}>{children}</div>
}

/** No `type` attribute, as today; unpicked rows take hover:bg-muted/50. */
export function SearchPickRow({
  picked,
  ...button
}: Omit<ComponentPropsWithRef<'button'>, 'className' | 'type'> & {
  readonly picked?: boolean
}) {
  return <button {...button} className={join(PICK_ROW, picked ? PICK_ROW_PICKED : PICK_ROW_IDLE)} />
}
