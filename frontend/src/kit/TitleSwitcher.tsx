/**
 * The page title that is also the switcher.
 *
 * Summer's session header and the weekend roster header both make the
 * program's name the page title AND the control that changes it. That markup
 * was duplicated verbatim between the two — a 100-character class string
 * included — which is exactly how the two surfaces drift apart on styling.
 * This holds the one copy. Its size and white ink are the heading's (`SessionHead`).
 *
 * Deliberately unopinionated about WHAT is being switched: it takes flat
 * value/label pairs rather than sessions, because the two callers key on
 * different things (a CampMinder session id, a weekend slug).
 */
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react'
import { ChevronDown } from 'lucide-react'

import { useHoldEscape } from './useHoldEscape'

export interface TitleSwitcherOption {
  /** What `onChange` reports — a session cm_id, a weekend slug. */
  value: string
  label: string
}

export interface TitleSwitcherProps {
  /**
   * Button text. NOT derived from the selected option: the weekend header
   * reads "Loading weekends…" and "Weekend not found" in the gaps where
   * nothing is resolved yet, and neither is an option you can pick.
   */
  label: string
  value: string
  options: TitleSwitcherOption[]
  onChange: (value: string) => void
  /**
   * Extra classes for the dropdown, chiefly its min-width — a weekend name
   * runs longer than a session name. Pass a LITERAL string: Tailwind scans
   * source text, so a value built at runtime compiles to nothing.
   */
  optionsClassName?: string
}

/** `useHoldEscape`, where the button's render prop says whether the list is open. */
function HoldEscape({ open }: { open: boolean }) {
  useHoldEscape(open)
  return null
}

export function TitleSwitcher({
  label,
  value,
  options,
  onChange,
  optionsClassName = 'min-w-[160px]',
}: TitleSwitcherProps) {
  return (
    <Listbox value={value} onChange={onChange}>
      <div className="relative">
        <ListboxButton className="flex cursor-pointer items-center gap-2 text-left outline-current focus-visible:outline-2">
          {({ open }) => (
            <>
              <HoldEscape open={open} />
              {label}
              <ChevronDown className="h-[15px] w-[15px] flex-none text-white/80 dark:text-white/80" />
            </>
          )}
        </ListboxButton>
        {/* The list opens inside the page's heading, so it takes its own letters back, with the body's spacing. */}
        <ListboxOptions
          transition
          className={`listbox-options w-auto font-sans [font-feature-settings:normal] font-normal tracking-[-0.011rem] ${optionsClassName}`}
        >
          {options.map((option) => (
            <ListboxOption
              key={option.value}
              value={option.value}
              className="listbox-option py-1.5"
            >
              {option.label}
            </ListboxOption>
          ))}
        </ListboxOptions>
      </div>
    </Listbox>
  )
}
