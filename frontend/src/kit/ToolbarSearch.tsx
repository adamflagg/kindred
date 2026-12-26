import { createElement } from 'react'
import type {
  ButtonHTMLAttributes,
  FormHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  Ref,
} from 'react'
import { Search, X } from 'lucide-react'

import { KIT_SEARCH_INPUT } from './kitStyles'

// Today's toolbar search boxes, captured as they render (kit capture 06). Every string is copied from its
// origin call site, including the missing dark: partners (heroUnpairedClear's clear button).

export type ToolbarSearchVariant =
  | 'hero'
  | 'heroUnpairedClear'
  | 'requests'
  | 'audit'
  | 'users'
  | 'drillDown'
  | 'parse'
  | 'pipeline'
  | 'config'
  | 'canonical'
  | 'aliases'
  | 'kitForm'
  | 'kitFixed'

interface SearchLook {
  readonly wrap: string
  readonly icon?: string
  readonly glyphBox?: string
  readonly input: string
  readonly clear?: string
  readonly clearIcon?: string
}

const HERO_ICON =
  'text-forest-300 pointer-events-none absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2'
const HERO_INPUT =
  'w-full rounded-lg border-2 border-transparent bg-white py-2.5 pr-10 pl-10 text-base shadow-sm transition-all placeholder:text-stone-400 focus:border-amber-400 focus:outline-none dark:bg-stone-800 dark:text-stone-100 dark:placeholder:text-stone-500 dark:focus:border-amber-500'
const GRID_ICON =
  'text-muted-foreground pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2'

const TOOLBAR_SEARCHES: Record<ToolbarSearchVariant, SearchLook> = {
  hero: {
    wrap: 'relative flex-1',
    icon: HERO_ICON,
    input: HERO_INPUT,
    clear:
      'absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-0.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-600 dark:text-stone-500 dark:hover:bg-stone-700 dark:hover:text-stone-300',
    clearIcon: 'h-4 w-4',
  },
  heroUnpairedClear: {
    wrap: 'relative flex-1',
    icon: HERO_ICON,
    input: HERO_INPUT,
    clear:
      'absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-0.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-600',
    clearIcon: 'h-4 w-4',
  },
  requests: {
    wrap: 'relative max-w-xs flex-1',
    icon: 'text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 transform',
    input: 'input-lodge w-full py-2 pl-9 text-sm',
  },
  audit: {
    wrap: 'relative min-w-[220px] flex-1',
    icon: 'text-muted-foreground absolute top-2.5 left-3 h-4 w-4',
    input:
      'bg-muted/40 border-border focus:ring-primary/20 w-full rounded-lg border py-2 pr-3 pl-9 text-sm focus:ring-2 focus:outline-none',
  },
  users: {
    wrap: 'relative',
    icon: 'text-muted-foreground absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2',
    input: 'bg-card border-border h-[34px] w-60 rounded-lg border pr-3 pl-8 text-sm',
  },
  drillDown: {
    wrap: 'relative flex-1',
    icon: 'text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2',
    input:
      'bg-background border-input focus:ring-ring w-full rounded-md border py-2 pr-4 pl-10 text-sm focus:ring-2 focus:outline-none',
  },
  parse: {
    wrap: 'relative',
    icon: 'text-bark-400 pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2',
    input:
      'dark:bg-bark-800 border-bark-200 dark:border-bark-700 hover:border-forest-400 dark:hover:border-forest-600 focus:ring-forest-500/20 focus:border-forest-500 placeholder:text-bark-400 dark:placeholder:text-bark-500 w-48 rounded-xl border-2 bg-white py-2.5 pr-8 pl-9 text-sm font-medium transition-all duration-200 focus:ring-2 focus:outline-none',
    clear:
      'hover:bg-bark-100 dark:hover:bg-bark-700 text-bark-400 hover:text-bark-600 dark:hover:text-bark-300 absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-1 transition-colors',
    clearIcon: 'h-3.5 w-3.5',
  },
  pipeline: {
    wrap: 'relative',
    icon: GRID_ICON,
    input:
      'border-bark-300 bg-parchment-50 text-foreground dark:border-bark-600 dark:bg-bark-800 w-52 rounded-md border py-1 pr-2 pl-7 text-xs focus:ring-1 focus:ring-amber-500/50 focus:outline-none',
  },
  config: {
    wrap: 'relative',
    icon: 'text-muted-foreground absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2',
    input:
      'bg-muted/30 dark:bg-muted/50 border-border focus:border-forest-500 focus:ring-forest-500 w-full rounded-lg border py-3 pr-12 pl-12 text-base focus:ring-1 focus:outline-none',
    clear: 'text-muted-foreground hover:text-foreground absolute top-1/2 right-4 -translate-y-1/2',
    clearIcon: 'h-5 w-5',
  },
  canonical: {
    wrap: 'relative',
    glyphBox: 'pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3',
    input:
      'border-border focus:border-forest-400 focus:ring-forest-400 dark:focus:border-forest-500 dark:focus:ring-forest-500 w-full rounded-lg border bg-white py-2 pr-4 pl-10 text-sm placeholder:text-stone-400 focus:ring-1 focus:outline-none dark:bg-stone-900/30 dark:placeholder:text-stone-500',
  },
  // the lodging forms' field as it was before KIT_FIELD (#3799), with the call site's own width and padding
  aliases: {
    wrap: 'relative w-full max-w-xs',
    icon: 'text-muted-foreground absolute top-2 left-2.5 h-4 w-4',
    input:
      'border-border bg-background focus:ring-primary/50 rounded-md border px-2 py-1.5 text-sm focus:ring-2 focus:outline-none w-full pl-8',
  },
  kitForm: { wrap: 'relative flex-none', icon: GRID_ICON, input: KIT_SEARCH_INPUT },
  kitFixed: { wrap: 'relative w-[220px] flex-none', icon: GRID_ICON, input: KIT_SEARCH_INPUT },
}

/** Today's toolbar search boxes: a relative box, the glyph, the input, and (some) a clear button. */
export function ToolbarSearch({
  variant,
  ref,
  clear,
  glyph,
  form,
  ...input
}: {
  readonly variant: ToolbarSearchVariant
  readonly ref?: Ref<HTMLInputElement>
  /** Passed only while the clear button shows; its own attributes (onClick, type, title, aria-label). */
  readonly clear?:
    Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'> | undefined
  /** `canonical` only: the glyph the module picks (Search while typing, Compass when empty). */
  readonly glyph?: ReactNode
  /** `kitForm` only: the box is a `<form>`; its own attributes (onSubmit, style) as the call site has them. */
  readonly form?: Omit<FormHTMLAttributes<HTMLFormElement>, 'className' | 'children'>
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'form'>) {
  const look = TOOLBAR_SEARCHES[variant]
  const children = (
    <>
      {look.glyphBox !== undefined ? (
        <div className={look.glyphBox}>{glyph}</div>
      ) : (
        <Search className={look.icon} />
      )}
      <input {...input} ref={ref} className={look.input} />
      {clear && (
        <button {...clear} className={look.clear}>
          <X className={look.clearIcon} />
        </button>
      )}
    </>
  )
  return variant === 'kitForm'
    ? createElement('form', { ...form, className: look.wrap }, children)
    : createElement('div', { className: look.wrap }, children)
}
