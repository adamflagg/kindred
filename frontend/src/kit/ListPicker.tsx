import { useEffect, useRef, useState, type ComponentPropsWithRef, type ReactNode } from 'react'
import {
  Combobox,
  ComboboxButton,
  ComboboxInput,
  ComboboxOption,
  ComboboxOptions,
  Listbox,
  ListboxButton,
  ListboxLabel,
  ListboxOption,
  ListboxOptions,
} from '@headlessui/react'
import { ChevronDown } from 'lucide-react'

import {
  KIT_FIELD_SELECT,
  KIT_PICKER,
  KIT_PICKER_CHECK,
  KIT_PICKER_OPTION,
  KIT_PICKER_OPTIONS,
} from './tokens'
import { matchesSearch } from './table'
import { useHoldEscape } from './useHoldEscape'

/**
 * Today's Headless UI Listbox pickers in the global `.listbox-*` dress, as parts. PROVISIONAL
 * (kit capture 05): every string is what a call site wore before capture, kept as-is. New code
 * uses Picker; C2 folds these into it.
 */
export type ListPickerFace =
  'filter' | 'filterPlain' | 'season' | 'band' | 'compare' | 'row' | 'kitSeason'

export type ListPickerOptionLook = 'snug' | 'roomy' | 'action' | 'draft' | 'rich' | 'kit'

const FACES: Record<
  ListPickerFace,
  { readonly button: string; readonly words?: string; readonly chevron: string }
> = {
  filter: {
    button: 'listbox-button-compact',
    words: 'truncate',
    chevron: 'text-muted-foreground h-4 w-4 flex-shrink-0',
  },
  filterPlain: { button: 'listbox-button-compact', chevron: 'text-muted-foreground h-4 w-4' },
  season: {
    button: 'listbox-button-compact disabled:cursor-wait disabled:opacity-50',
    chevron: 'text-muted-foreground h-4 w-4',
  },
  // On the green band of a board, holding a `BandPlace`: as wide as its words, and the name is cut when room runs out.
  band: {
    button:
      'flex h-[22px] max-w-full cursor-pointer items-center gap-[7px] rounded-[7px] border border-white/22 bg-white/12 px-[7px] transition-colors outline-current text-white hover:bg-white/20 focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-70 dark:border-white/22 dark:bg-white/12 dark:text-white dark:hover:bg-white/20',
    words: 'min-w-0',
    chevron: 'h-3.5 w-3.5 flex-shrink-0 text-white/80 dark:text-white/80',
  },
  compare: {
    button: 'listbox-button font-medium',
    words: 'truncate',
    chevron: 'text-muted-foreground h-5 w-5 flex-shrink-0',
  },
  row: {
    // The app's one field (owner 2026-12-23, #3799): it sits beside the write-in name field.
    button: `${KIT_FIELD_SELECT} flex items-center gap-2 text-left`,
    words: 'min-w-0 flex-1 truncate',
    chevron: 'text-muted-foreground h-4 w-4 flex-shrink-0',
  },
  kitSeason: {
    button: `${KIT_PICKER} disabled:cursor-wait`,
    chevron: 'text-muted-foreground h-3.5 w-3.5',
  },
}

const OPTION_LOOKS: Record<ListPickerOptionLook, string> = {
  snug: 'listbox-option py-1.5',
  roomy: 'listbox-option',
  action: 'listbox-option text-primary border-border mt-1 border-t py-1.5 pt-2 font-medium',
  draft:
    'listbox-option border-2 border-dashed border-amber-400 bg-amber-50/40 font-semibold dark:bg-amber-900/20',
  rich: 'listbox-option flex items-center gap-1.5 py-1.5',
  kit: KIT_PICKER_OPTION,
}

const CAPTION = 'text-muted-foreground mb-2 block text-xs font-semibold tracking-wider uppercase'
const GROUP_RULE = 'border-border my-1 border-t'
const GROUP_LABEL =
  'text-muted-foreground px-3 py-1 text-[10px] font-semibold tracking-wider uppercase'
const HEADING =
  'text-muted-foreground border-border mt-1 border-t px-4 py-1.5 text-xs font-semibold tracking-wider uppercase'

const join = (...parts: ReadonlyArray<string | false | undefined>) =>
  parts.filter(Boolean).join(' ')

export function ListPicker<V>({
  value,
  onChange,
  disabled,
  caption,
  wrap = true,
  children,
}: {
  readonly value: V
  readonly onChange: (value: V) => void
  readonly disabled?: boolean | undefined
  /** A ListboxLabel above the box (ScenarioComparison's "Compare From (Before)"). */
  readonly caption?: string | undefined
  /** Wrap button + list in <div className="relative"> (default true). SessionHeader passes false. */
  readonly wrap?: boolean | undefined
  readonly children: ReactNode
}) {
  return (
    <Listbox value={value} onChange={onChange} {...(disabled === undefined ? {} : { disabled })}>
      {caption === undefined ? (
        // A single child: Headless UI's Fragment passes its state attributes down to it.
        wrap ? (
          <div className="relative">{children}</div>
        ) : (
          children
        )
      ) : (
        <>
          <ListboxLabel className={CAPTION}>{caption}</ListboxLabel>
          {wrap ? <div className="relative">{children}</div> : children}
        </>
      )}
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
  muted,
  title,
  'aria-label': ariaLabel,
  children,
}: {
  readonly face: ListPickerFace
  /** Layout only (max-w-40, max-w-[130px] min-w-[130px], min-w-[80px], w-56). */
  readonly className?: string | undefined
  /** Mutes the words (the `compare` face's empty "Select a scenario..."). */
  readonly muted?: boolean | undefined
  readonly title?: string | undefined
  readonly 'aria-label'?: string | undefined
  /** The words the button reads. */
  readonly children: ReactNode
}) {
  const f = FACES[face]
  const words = join(f.words, muted && 'text-muted-foreground') || undefined
  return (
    <ListboxButton className={join(f.button, className)} title={title} aria-label={ariaLabel}>
      {({ open }) => (
        <>
          <HoldEscape open={open} />
          <span className={words}>{children}</span>
          <ChevronDown className={f.chevron} />
        </>
      )}
    </ListboxButton>
  )
}

export function ListPickerOptions({
  look = 'app',
  className,
  static: isStatic,
  children,
}: {
  /** 'app' = global .listbox-options + className; 'kit' = KIT_PICKER_OPTIONS (className ignored). Default 'app'. */
  readonly look?: 'app' | 'kit'
  /** Width only, a literal: 'w-auto min-w-[180px]', 'w-full', 'w-max min-w-full'. */
  readonly className?: string | undefined
  /** Render open without a click (the gallery specimens). */
  readonly static?: boolean | undefined
  readonly children: ReactNode
}) {
  return (
    <ListboxOptions
      transition
      {...(isStatic ? { static: true } : {})}
      className={look === 'kit' ? KIT_PICKER_OPTIONS : join('listbox-options', className)}
    >
      {children}
    </ListboxOptions>
  )
}

export function ListPickerOption<V>({
  value,
  look = 'snug',
  muted,
  disabled,
  title,
  children,
}: {
  readonly value: V
  readonly look?: ListPickerOptionLook
  readonly muted?: boolean | undefined
  readonly disabled?: boolean | undefined
  /** Spread only when defined. */
  readonly title?: string | undefined
  readonly children: ReactNode
}) {
  const className = join(OPTION_LOOKS[look], muted && 'text-muted-foreground')
  const disabledProps = disabled === undefined ? {} : { disabled }
  const titleProps = title === undefined ? {} : { title }
  return (
    <ListboxOption value={value} className={className} {...disabledProps} {...titleProps}>
      {look === 'kit'
        ? ({ selected }) => (
            <>
              {selected && (
                <span className={KIT_PICKER_CHECK} aria-hidden>
                  ✓
                </span>
              )}
              {children}
            </>
          )
        : children}
    </ListboxOption>
  )
}

export function ListPickerGroup({
  id,
  label,
  children,
}: {
  readonly id: string
  readonly label: string
  readonly children: ReactNode
}) {
  return (
    <div role="group" aria-labelledby={id}>
      <div className={GROUP_RULE} />
      <div id={id} className={GROUP_LABEL}>
        {label}
      </div>
      {children}
    </div>
  )
}

export function ListPickerHeading({ children }: { readonly children: ReactNode }) {
  return <div className={HEADING}>{children}</div>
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
              <ComboboxOption value="" className={OPTION_LOOKS.snug}>
                {placeholder}
              </ComboboxOption>
            )}
            {matches.map((choice) => (
              <ComboboxOption key={choice.value} value={choice.value} className={OPTION_LOOKS.rich}>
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
