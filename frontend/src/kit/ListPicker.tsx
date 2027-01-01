import { useEffect, useRef, useState, type ComponentPropsWithRef, type ReactNode } from 'react'
import {
  Combobox,
  ComboboxButton,
  ComboboxInput,
  ComboboxOption,
  ComboboxOptions,
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from '@headlessui/react'
import { ChevronDown } from 'lucide-react'

import { KIT_FIELD_SELECT, KIT_PICKER_CHECK, KIT_PICKER_OPTION, KIT_PICKER_OPTIONS } from './tokens'
import { placeList } from './listPlace'
import { matchesSearch } from './table'
import { useHoldEscape } from './useHoldEscape'

/**
 * What `Picker` can't draw, as parts: the scenario picker on a board's green band (its own face, and a last row that is
 * an action), and `FilterListPicker`, a picker staff type into. PROVISIONAL (kit capture 05). Everything else is `Picker`.
 */
export type ListPickerFace = 'band' | 'row'

const FACES: Record<
  ListPickerFace,
  { readonly button: string; readonly words: string; readonly chevron: string }
> = {
  // On the green band of a board, holding a `BandPlace`: as wide as its words, and the name is cut when room runs out.
  band: {
    button:
      'flex h-[22px] max-w-full cursor-pointer items-center gap-[7px] rounded-[7px] border border-white/22 bg-white/12 px-[7px] transition-colors outline-current text-white hover:bg-white/20 focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-70 dark:border-white/22 dark:bg-white/12 dark:text-white dark:hover:bg-white/20',
    words: 'min-w-0',
    chevron: 'h-3.5 w-3.5 flex-shrink-0 text-white/80 dark:text-white/80',
  },
  row: {
    // The app's one field (owner 2026-12-23, #3799): it sits beside the write-in name field.
    button: `${KIT_FIELD_SELECT} flex items-center gap-2 text-left`,
    words: 'min-w-0 flex-1 truncate',
    chevron: 'text-muted-foreground h-4 w-4 flex-shrink-0',
  },
}

/** FilterListPicker's rows: the empty choice, and a choice that can carry a mark and a detail. */
const FILTER_ROW = 'listbox-option py-1.5'
const FILTER_ROW_RICH = 'listbox-option flex items-center gap-1.5 py-1.5'

const join = (...parts: ReadonlyArray<string | false | undefined>) =>
  parts.filter(Boolean).join(' ')

/** The button and the list go side by side in one box the caller draws, so the list stands under the button. */
export function ListPicker<V>({
  value,
  onChange,
  disabled = false,
  children,
}: {
  readonly value: V
  readonly onChange: (value: V) => void
  readonly disabled?: boolean | undefined
  readonly children: ReactNode
}) {
  return (
    <Listbox value={value} onChange={onChange} disabled={disabled}>
      {children}
    </Listbox>
  )
}

/** `useHoldEscape`, where the button's render prop says whether the list is open. */
function HoldEscape({ open }: { open: boolean }) {
  useHoldEscape(open)
  return null
}

export function ListPickerButton({
  face,
  className,
  title,
  'aria-label': ariaLabel,
  children,
}: {
  readonly face: ListPickerFace
  /** Layout only (w-56). */
  readonly className?: string | undefined
  readonly title?: string | undefined
  readonly 'aria-label'?: string | undefined
  /** What the button reads. */
  readonly children: ReactNode
}) {
  const f = FACES[face]
  return (
    <ListboxButton className={join(f.button, className)} title={title} aria-label={ariaLabel}>
      {({ open }) => (
        <>
          <HoldEscape open={open} />
          <span className={f.words}>{children}</span>
          <ChevronDown className={f.chevron} />
        </>
      )}
    </ListboxButton>
  )
}

/** `Picker`'s white list. */
export function ListPickerOptions({
  static: isStatic,
  children,
}: {
  /** Render open without a click (the gallery specimens). */
  readonly static?: boolean | undefined
  readonly children: ReactNode
}) {
  return (
    <ListboxOptions
      transition
      ref={placeList}
      {...(isStatic ? { static: true } : {})}
      className={KIT_PICKER_OPTIONS}
    >
      {children}
    </ListboxOptions>
  )
}

/** `Picker`'s row. `look="action"` is a last row that does something instead of being picked, under a rule. */
export function ListPickerOption<V>({
  value,
  look = 'choice',
  children,
}: {
  readonly value: V
  readonly look?: 'choice' | 'action'
  readonly children: ReactNode
}) {
  if (look === 'action')
    return (
      <>
        <div className="border-border mx-1 my-[3px] border-t" role="presentation" />
        <ListboxOption value={value} className={`${KIT_PICKER_OPTION} text-primary font-medium`}>
          {children}
        </ListboxOption>
      </>
    )
  return (
    <ListboxOption value={value} className={KIT_PICKER_OPTION}>
      {({ selected }) => (
        <>
          {selected && (
            <span className={KIT_PICKER_CHECK} aria-hidden>
              ✓
            </span>
          )}
          {children}
        </>
      )}
    </ListboxOption>
  )
}

/** One choice in a FilterListPicker. */
export interface FilterListChoice {
  readonly value: string
  /** The choice's name, and what the closed picker reads once it is picked. */
  readonly label: string
  /** Other names typing finds it by. */
  readonly alsoMatch?: readonly string[] | undefined
  /** An icon after the name. */
  readonly mark?: ReactNode
  /** Small grey words after the name; typing doesn't search them. */
  readonly detail?: string | undefined
}

/** Sits exactly over the button's words (left-px is its border). The chevron still shows, and still closes the list. */
const FILTER_INPUT =
  'placeholder:text-muted-foreground absolute inset-y-0 left-px right-7 bg-transparent px-2 text-[13.5px] focus:outline-none'
const FILTER_OPEN = 'ring-primary/20 ring-2'
const FILTER_EMPTY = 'text-muted-foreground px-4 py-1.5 text-sm'

/** Headless takes a combobox's button out of the Tab order, for its input. Ours is hidden until the list opens. */
function FilterButton(props: ComponentPropsWithRef<'button'>) {
  return <button {...props} tabIndex={0} />
}

/**
 * A ListPicker staff type into (kindred#2892), for a list too long to scan. Closed it is a ListPicker to the pixel;
 * open, its box takes the typing and the matches are listed underneath. `''` is the empty choice, which steps aside
 * while something is typed so that Enter picks a match.
 */
export function FilterListPicker({
  face,
  value,
  onChange,
  choices,
  placeholder,
  noMatch,
  className,
  disabled = false,
  'aria-label': ariaLabel,
}: {
  readonly face: ListPickerFace
  readonly value: string
  readonly onChange: (value: string) => void
  readonly choices: readonly FilterListChoice[]
  /** The empty choice, and what the picker reads while it is picked. */
  readonly placeholder: string
  /** Shown in place of the list when nothing matches ("No guest matches"). */
  readonly noMatch: string
  /** Layout only (w-56). */
  readonly className?: string | undefined
  readonly disabled?: boolean | undefined
  readonly 'aria-label': string
}) {
  const [query, setQuery] = useState('')
  // Headless picks the lit row on Tab, and the mouse resting on a row lights it. A ListPicker never did.
  const tabbing = useRef(false)
  const matches = choices.filter((choice) =>
    matchesSearch([choice.label, ...(choice.alsoMatch ?? [])], query)
  )
  const words = choices.find((choice) => choice.value === value)?.label ?? placeholder
  const f = FACES[face]
  return (
    <Combobox
      value={value}
      // Headless sends null when the typed text is cleared. That is not a pick.
      onChange={(next: string | null) => {
        if (next !== null && !tabbing.current) onChange(next)
      }}
      onClose={() => {
        tabbing.current = false
        setQuery('')
      }}
      disabled={disabled}
    >
      {({ open }) => (
        <div
          className="relative"
          onKeyDownCapture={(event) => {
            if (open && event.key === 'Tab') tabbing.current = true
          }}
          onKeyDown={(event) => {
            // The page is still shut off as the list closes, so the browser's own Tab would leave it. Back to
            // the button instead, as Esc goes.
            if (open && event.key === 'Tab') event.preventDefault()
          }}
        >
          <HoldEscape open={open} />
          <ComboboxButton
            as={FilterButton}
            className={join(f.button, className, open && FILTER_OPEN)}
            aria-label={ariaLabel}
          >
            <span className={join(f.words, open && 'invisible') || undefined}>{words}</span>
            <ChevronDown className={f.chevron} />
          </ComboboxButton>
          <FilterInput open={open} label={ariaLabel} placeholder={words} onType={setQuery} />
          <ComboboxOptions transition className="listbox-options w-max min-w-full">
            {query.trim() === '' && (
              <ComboboxOption value="" className={FILTER_ROW}>
                {placeholder}
              </ComboboxOption>
            )}
            {matches.map((choice) => (
              <ComboboxOption key={choice.value} value={choice.value} className={FILTER_ROW_RICH}>
                <span>{choice.label}</span>
                {choice.mark}
                {choice.detail !== undefined && (
                  <span className="text-muted-foreground text-xs">{choice.detail}</span>
                )}
              </ComboboxOption>
            ))}
            {matches.length === 0 && <div className={FILTER_EMPTY}>{noMatch}</div>}
          </ComboboxOptions>
        </div>
      )}
    </Combobox>
  )
}

/**
 * Always there, as Headless expects: it shuts off the rest of the page while the list is open, and would shut off an
 * input that turned up later. Hidden until then; opening gives it the focus, closing empties it and gives that back.
 */
function FilterInput({
  open,
  label,
  placeholder,
  onType,
}: {
  open: boolean
  label: string
  placeholder: string
  onType: (typed: string) => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const input = ref.current
    if (!open || input === null) return
    const button = input.parentElement?.querySelector('button')
    input.focus()
    return () => {
      input.value = ''
      // Closed by a click elsewhere, focus is already where staff put it.
      if (document.activeElement === document.body || document.activeElement === input) {
        button?.focus()
      }
    }
  }, [open])
  return (
    <ComboboxInput
      ref={ref}
      style={open ? undefined : { visibility: 'hidden' }}
      aria-label={label}
      autoComplete="off"
      placeholder={placeholder}
      displayValue={() => ''}
      onChange={(event) => {
        onType(event.target.value)
      }}
      className={FILTER_INPUT}
    />
  )
}
