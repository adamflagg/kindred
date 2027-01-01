import type { ButtonHTMLAttributes, FormHTMLAttributes, InputHTMLAttributes, Ref } from 'react'
import { Search, X } from 'lucide-react'

import { KIT_SEARCH_INPUT } from './kitStyles'

// The app's two search boxes above a list (owner, 2026-12-31): the small one at the right of the list's row, and the
// big one in the camper lists' green bar.

export type ToolbarSearchSize = 'small' | 'big'

interface SearchLook {
  readonly wrap: string
  readonly icon: string
  readonly input: string
  readonly clear: string
  readonly clearIcon: string
}

const TOOLBAR_SEARCHES: Record<ToolbarSearchSize, SearchLook> = {
  small: {
    wrap: 'relative max-w-full',
    icon: 'text-muted-foreground pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2',
    input: KIT_SEARCH_INPUT,
    clear:
      'text-muted-foreground hover:text-foreground absolute top-1/2 right-1 -translate-y-1/2 rounded p-1',
    clearIcon: 'h-3.5 w-3.5',
  },
  big: {
    wrap: 'relative flex-1',
    icon: 'text-forest-300 pointer-events-none absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2',
    input:
      'w-full rounded-lg border-2 border-transparent bg-white py-2.5 pr-10 pl-10 text-base shadow-sm transition-all placeholder:text-stone-400 focus:border-amber-400 focus:outline-none dark:bg-stone-800 dark:text-stone-100 dark:placeholder:text-stone-500 dark:focus:border-amber-500',
    clear:
      'absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-0.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-600 dark:text-stone-500 dark:hover:bg-stone-700 dark:hover:text-stone-300',
    clearIcon: 'h-4 w-4',
  },
}

/** The search above a list: the glyph, the input and, while there is something to clear, a clear button. */
export function ToolbarSearch({
  size = 'small',
  width = 220,
  minWidth,
  ref,
  clear,
  form,
  ...input
}: {
  readonly size?: ToolbarSearchSize
  /** `small` only: wide enough for its hint. `big` fills its row. */
  readonly width?: number
  /** `small` only: gives way down to this where its row is short of room (`ToolbarRow`'s `rightMin`). */
  readonly minWidth?: number
  readonly ref?: Ref<HTMLInputElement>
  /** Passed only while the clear button shows; its own attributes (onClick, type, title, aria-label). */
  readonly clear?:
    Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'> | undefined
  /** A search sent on Enter: the box is a `<form>` with these attributes. */
  readonly form?: Omit<FormHTMLAttributes<HTMLFormElement>, 'className' | 'children' | 'style'>
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'form' | 'size' | 'width'>) {
  const look = TOOLBAR_SEARCHES[size]
  const box =
    size === 'small'
      ? {
          className: `${look.wrap} ${minWidth === undefined ? 'flex-none' : 'shrink'}`,
          style: { width, minWidth },
        }
      : { className: look.wrap }
  const children = (
    <>
      <Search className={look.icon} />
      <input
        {...input}
        ref={ref}
        className={clear && size === 'small' ? `${look.input} !pr-7` : look.input}
      />
      {clear && (
        <button {...clear} className={look.clear}>
          <X className={look.clearIcon} />
        </button>
      )}
    </>
  )
  return form ? (
    <form {...form} {...box}>
      {children}
    </form>
  ) : (
    <div {...box}>{children}</div>
  )
}
