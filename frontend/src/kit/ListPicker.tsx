import type { ReactNode } from 'react'
import {
  Listbox,
  ListboxButton,
  ListboxLabel,
  ListboxOption,
  ListboxOptions,
} from '@headlessui/react'
import { ChevronDown } from 'lucide-react'

import { KIT_PICKER, KIT_PICKER_CHECK, KIT_PICKER_OPTION, KIT_PICKER_OPTIONS } from './tokens'
import { useHoldEscape } from './useHoldEscape'

/**
 * Today's Headless UI Listbox pickers in the global `.listbox-*` dress, as parts. PROVISIONAL
 * (kit capture 05): every string is what a call site wore before capture, kept as-is. New code
 * uses Picker; C2 folds these into it.
 */
export type ListPickerFace =
  'filter' | 'filterPlain' | 'season' | 'scenario' | 'compare' | 'row' | 'kitSeason'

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
  scenario: {
    button: 'listbox-button-compact',
    words: 'flex-1 truncate text-left',
    chevron: 'text-muted-foreground h-4 w-4 flex-shrink-0',
  },
  compare: {
    button: 'listbox-button font-medium',
    words: 'truncate',
    chevron: 'text-muted-foreground h-5 w-5 flex-shrink-0',
  },
  row: {
    button:
      'border-border bg-background focus:ring-primary/50 rounded-md border px-2 py-1.5 text-sm focus:ring-2 focus:outline-none flex cursor-pointer items-center gap-2 text-left',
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
