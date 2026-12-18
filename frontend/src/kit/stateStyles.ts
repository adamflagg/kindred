/**
 * The class strings behind the kit's loading, empty and failed states (family `state`). Data only:
 * every value is one whole class string copied from the markup it replaced, so Tailwind's scanner
 * sees it and the emitted CSS does not change. Missing `dark:` partners are deliberate copies.
 */

export type SpinnerSize = '3' | '3.5' | '4' | '5' | '6' | '8' | '10' | '12'
export const SPINNER_SIZE: Readonly<Record<SpinnerSize, string>> = {
  '3': 'h-3 w-3',
  '3.5': 'h-3.5 w-3.5',
  '4': 'h-4 w-4',
  '5': 'h-5 w-5',
  '6': 'h-6 w-6',
  '8': 'h-8 w-8',
  '10': 'h-10 w-10',
  '12': 'h-12 w-12',
}

export type SpinnerTone =
  'inherit' | 'primary' | 'muted' | 'forest' | 'forestPaired' | 'blue' | 'sky'
export const SPINNER_TONE: Readonly<Record<SpinnerTone, string>> = {
  inherit: '',
  primary: 'text-primary',
  muted: 'text-muted-foreground',
  forest: 'text-forest-600',
  forestPaired: 'text-forest-600 dark:text-forest-400',
  blue: 'text-blue-600',
  sky: 'text-sky-600',
}

export type SpinnerRingVariant =
  'muted' | 'mutedHeavy' | 'stone' | 'stoneLight' | 'bottom' | 'onPrimary' | 'lodge'
export const SPINNER_RING: Readonly<Record<SpinnerRingVariant, string>> = {
  muted: 'border-muted border-t-primary animate-spin rounded-full border-2',
  mutedHeavy: 'border-muted border-t-primary animate-spin rounded-full border-4',
  stone:
    'border-t-forest-600 dark:border-t-forest-400 animate-spin rounded-full border-4 border-stone-200 dark:border-stone-700',
  stoneLight:
    'border-t-forest-600 dark:border-t-forest-400 animate-spin rounded-full border-3 border-stone-200 dark:border-stone-700',
  bottom: 'border-primary animate-spin rounded-full border-b-2',
  onPrimary: 'border-primary-foreground animate-spin rounded-full border-2 border-t-transparent',
  lodge: 'spinner-lodge',
}

export interface LoadingBlockLook {
  tag: 'div' | 'span' | 'p'
  outer: string
  inner?: string
  mark:
    | { ring: SpinnerRingVariant; size?: SpinnerSize; className?: string }
    | { tone: SpinnerTone; size: SpinnerSize; className?: string }
  /** `tag: null` = the words are a bare text node. A look without `words` draws no words element. */
  words?: { tag: 'span' | 'p' | 'div' | null; className: string }
}

const MUTED_WORDS = 'text-muted-foreground'
const PAGE_OUTER = 'flex items-center justify-center py-12'
const COL_3 = 'flex flex-col items-center gap-3'
const SPLASH = 'flex h-64 items-center justify-center'

export const LOADING_BLOCK = {
  page: {
    tag: 'div',
    outer: PAGE_OUTER,
    mark: { tone: 'primary', size: '8' },
    words: { tag: 'span', className: 'text-muted-foreground ml-2' },
  },
  pageMuted: {
    tag: 'div',
    outer: PAGE_OUTER,
    mark: { tone: 'muted', size: '6' },
    words: { tag: 'span', className: 'text-muted-foreground ml-2' },
  },
  cell: {
    tag: 'div',
    outer: 'flex items-center justify-center',
    mark: { tone: 'primary', size: '6' },
    words: { tag: 'span', className: 'text-muted-foreground ml-2' },
  },
  card: {
    tag: 'div',
    outer: 'text-muted-foreground flex items-center justify-center gap-2 py-8 text-sm',
    mark: { tone: 'primary', size: '5' },
    words: { tag: null, className: '' },
  },
  modal: {
    tag: 'div',
    outer: 'text-muted-foreground flex items-center justify-center gap-2 py-12',
    mark: { tone: 'inherit', size: '4' },
    words: { tag: null, className: '' },
  },
  admin: {
    tag: 'div',
    outer: 'flex items-center justify-center py-8',
    mark: { tone: 'muted', size: '5' },
    words: { tag: 'span', className: 'text-muted-foreground ml-2 text-sm' },
  },
  panel: {
    tag: 'div',
    outer: 'flex items-center justify-center py-4',
    mark: { ring: 'muted', size: '5' },
    words: { tag: 'span', className: 'text-muted-foreground ml-2 text-sm' },
  },
  sessions: {
    tag: 'div',
    outer: SPLASH,
    inner: 'flex flex-col items-center gap-4',
    mark: { ring: 'lodge', size: '10' },
    words: { tag: 'p', className: 'text-muted-foreground text-sm font-medium' },
  },
  campers: {
    tag: 'div',
    outer: SPLASH,
    inner: COL_3,
    mark: { ring: 'stone', size: '8' },
    words: { tag: 'p', className: 'text-sm text-stone-500 dark:text-stone-400' },
  },
  campersAlt: {
    tag: 'div',
    outer: SPLASH,
    inner: COL_3,
    mark: { ring: 'stone', size: '8' },
    words: { tag: 'p', className: 'dark:text-muted-foreground text-sm text-stone-500' },
  },
  debug: {
    tag: 'div',
    outer:
      'card-lodge bg-parchment-100/30 dark:bg-bark-900/20 flex h-64 items-center justify-center',
    inner: COL_3,
    mark: { tone: 'forest', size: '6' },
    words: { tag: 'span', className: 'text-muted-foreground text-sm' },
  },
  debugTall: {
    tag: 'div',
    outer:
      'card-lodge bg-parchment-100/30 dark:bg-bark-900/20 flex h-96 items-center justify-center',
    inner: COL_3,
    mark: { tone: 'forest', size: '8' },
    words: { tag: 'span', className: 'text-muted-foreground text-sm' },
  },
  debugOverlay: {
    tag: 'div',
    outer:
      'bg-parchment-100/50 dark:bg-bark-900/30 absolute inset-0 flex items-center justify-center',
    inner: COL_3,
    mark: { tone: 'forest', size: '8' },
    words: { tag: 'span', className: 'text-muted-foreground text-sm' },
  },
  overlay: {
    tag: 'div',
    outer: 'bg-card/80 absolute inset-0 z-10 flex items-center justify-center backdrop-blur-sm',
    inner: COL_3,
    mark: { ring: 'lodge', size: '8' },
    words: { tag: 'div', className: 'text-muted-foreground text-sm' },
  },
  amber: {
    tag: 'div',
    outer: 'flex items-center gap-2 py-2 text-sm text-amber-600',
    mark: { tone: 'inherit', size: '4' },
    words: { tag: null, className: '' },
  },
  amberPaired: {
    tag: 'div',
    outer: 'flex items-center gap-2 text-sm text-amber-600 dark:text-amber-400',
    mark: { tone: 'inherit', size: '4' },
    words: { tag: null, className: '' },
  },
  inline: {
    tag: 'div',
    outer: 'text-muted-foreground flex items-center gap-2 text-sm',
    mark: { tone: 'inherit', size: '4' },
    words: { tag: null, className: '' },
  },
  inlineSpan: {
    tag: 'div',
    outer: 'text-muted-foreground flex items-center gap-2',
    mark: { tone: 'inherit', size: '4' },
    words: { tag: 'span', className: 'text-sm' },
  },
  summary: {
    tag: 'div',
    outer: 'flex items-center gap-2 py-4 text-sm',
    mark: { tone: 'inherit', size: '4' },
    words: { tag: 'span', className: MUTED_WORDS },
  },
  xs: {
    tag: 'span',
    outer: 'text-muted-foreground mt-0.5 inline-flex items-center gap-1 text-xs',
    mark: { tone: 'inherit', size: '3' },
    words: { tag: null, className: '' },
  },
  solverRuns: {
    tag: 'div',
    outer:
      'text-muted-foreground flex items-center justify-center rounded-xl border border-gray-200 bg-white py-12',
    mark: { tone: 'primary', size: '6', className: 'mr-2' },
    words: { tag: null, className: '' },
  },
  lodgeCard: {
    tag: 'div',
    outer: 'card-lodge flex min-h-[300px] items-center justify-center p-8',
    mark: { ring: 'lodge' },
  },
  parentInput: {
    tag: 'div',
    outer: 'text-muted-foreground flex items-center gap-2 px-3 py-2 text-sm italic',
    mark: { ring: 'lodge', size: '4' },
    words: { tag: 'span', className: '' },
  },
  floating: {
    tag: 'div',
    outer: 'animate-fade-in fixed right-6 bottom-24 z-50',
    inner: 'card-lodge shadow-lodge-lg flex items-center gap-3 px-4 py-2.5',
    mark: { ring: 'lodge', size: '4' },
    words: { tag: 'span', className: 'text-foreground text-sm font-medium' },
  },
  veil: {
    tag: 'div',
    outer: 'bg-background/80 absolute inset-0 flex items-center justify-center rounded-xl',
    mark: { tone: 'primary', size: '4' },
  },
} as const satisfies Record<string, LoadingBlockLook>

export type LoadingBlockVariant = keyof typeof LOADING_BLOCK

/** A lone text line standing in for a region (loading, failed, empty). One tone per look today. */
export type StateLineTone =
  | 'bare'
  | 'muted'
  | 'mutedSm'
  | 'mutedSmItalic'
  | 'mutedXs'
  | 'gray'
  | 'barkSm'
  | 'red500Sm'
  | 'red600SmPaired'
  | 'red700Paired'
  | 'destructive'
  | 'destructiveSm'

export const STATE_LINE: Readonly<Record<StateLineTone, string | undefined>> = {
  bare: undefined,
  muted: 'text-muted-foreground',
  mutedSm: 'text-muted-foreground text-sm',
  mutedSmItalic: 'text-muted-foreground text-sm italic',
  mutedXs: 'text-muted-foreground text-xs',
  gray: 'text-gray-500',
  barkSm: 'text-bark-500 dark:text-bark-400 text-sm',
  red500Sm: 'text-sm text-red-500',
  red600SmPaired: 'text-sm text-red-600 dark:text-red-400',
  red700Paired: 'text-red-700 dark:text-red-300',
  destructive: 'text-destructive',
  destructiveSm: 'text-destructive text-sm',
}

/** One empty or failed panel. '' / undefined = the part is absent. Every string is copied from today's markup. */
export interface PanelLook {
  tag: 'div' | 'p'
  outer: string
  inner?: string
  iconTile?: string
  icon?: string
  body?: string
  /** No `title` look = the title is a bare text node. */
  title?: { tag: 'h1' | 'h2' | 'h3' | 'p' | 'span' | 'div'; className: string | undefined }
  detail?: { tag: 'p' | 'span'; className: string }
  note?: { tag: 'p'; className: string }
}

export const EMPTY_PANEL = {
  weekends: {
    tag: 'div',
    outer:
      'dark:bg-card flex flex-col items-center justify-center rounded-xl border border-dashed border-stone-300 bg-white px-8 py-16 text-center dark:border-stone-600',
    iconTile: 'bg-muted/50 mb-4 flex h-16 w-16 items-center justify-center rounded-2xl',
    icon: 'text-muted-foreground h-8 w-8',
    title: { tag: 'h2', className: 'font-display mb-2 text-xl font-semibold' },
    detail: { tag: 'p', className: 'text-muted-foreground max-w-sm text-sm' },
  },
  sessions: {
    tag: 'div',
    outer:
      'card-lodge flex flex-col items-center justify-center border-dashed px-8 py-16 text-center',
    iconTile: 'bg-muted/50 mb-4 flex h-16 w-16 items-center justify-center rounded-2xl',
    icon: 'text-muted-foreground h-8 w-8',
    title: { tag: 'h2', className: 'font-display mb-2 text-xl font-semibold' },
    detail: { tag: 'p', className: 'text-muted-foreground max-w-sm' },
  },
  geo: {
    tag: 'div',
    outer: 'card-lodge p-8 text-center',
    icon: 'text-muted-foreground mx-auto mb-4 h-12 w-12',
    title: { tag: 'h2', className: 'text-foreground mb-2 text-lg font-semibold' },
    detail: { tag: 'p', className: 'text-muted-foreground' },
    note: { tag: 'p', className: 'text-muted-foreground mt-2 text-sm' },
  },
  roster: {
    tag: 'div',
    outer:
      'dark:bg-card rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center dark:border-stone-600',
    title: { tag: 'p', className: 'text-foreground text-sm font-medium' },
    detail: { tag: 'p', className: 'text-muted-foreground mt-1 text-sm' },
  },
  campers: {
    tag: 'div',
    outer: 'px-6 py-16 text-center',
    iconTile:
      'mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-stone-100 dark:bg-stone-800',
    icon: 'h-8 w-8 text-stone-400 dark:text-stone-500',
    title: {
      tag: 'h3',
      className: 'mb-1 text-lg font-semibold text-stone-700 dark:text-stone-200',
    },
    detail: { tag: 'p', className: 'mb-4 text-stone-500 dark:text-stone-400' },
  },
  campersAlt: {
    tag: 'div',
    outer: 'px-6 py-16 text-center',
    iconTile:
      'dark:bg-muted mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-stone-100',
    icon: 'dark:text-muted-foreground h-8 w-8 text-stone-400',
    title: {
      tag: 'h3',
      className: 'dark:text-foreground mb-1 text-lg font-semibold text-stone-700',
    },
    detail: { tag: 'p', className: 'dark:text-muted-foreground mb-4 text-stone-500' },
  },
  bunkGraph: {
    tag: 'div',
    outer: 'px-4 text-center text-gray-500',
    icon: 'mx-auto mb-4 h-12 w-12 text-gray-400',
    title: { tag: 'h3', className: 'mb-2 text-lg font-medium' },
    detail: { tag: 'p', className: 'text-sm' },
  },
  scenarios: {
    tag: 'div',
    outer: 'py-8 text-center',
    icon: 'text-muted-foreground mx-auto mb-3 h-12 w-12',
    title: { tag: 'p', className: 'text-muted-foreground' },
    detail: { tag: 'p', className: 'text-muted-foreground mt-1 text-sm' },
  },
  groups: {
    tag: 'div',
    outer: 'p-6 text-center',
    icon: 'text-muted-foreground mx-auto mb-4 h-12 w-12',
    title: { tag: 'p', className: 'text-muted-foreground mb-4' },
    detail: { tag: 'p', className: 'text-muted-foreground text-sm' },
  },
  config: {
    tag: 'div',
    outer: 'text-muted-foreground py-12 text-center',
    icon: 'mx-auto mb-3 h-10 w-10 opacity-50',
    title: { tag: 'p', className: 'text-base' },
  },
  bunks: {
    tag: 'div',
    outer: 'bg-card border-border rounded-xl border p-8 text-center',
    icon: 'text-muted-foreground/30 mx-auto mb-3 h-12 w-12',
    title: { tag: 'p', className: 'text-muted-foreground font-medium' },
  },
  sheets: {
    tag: 'div',
    outer: 'bg-card border-border rounded-lg border p-6 text-center',
    icon: 'text-muted-foreground mx-auto mb-2 h-8 w-8',
    title: { tag: 'p', className: 'text-muted-foreground mb-3 text-sm' },
  },
  users: {
    tag: 'div',
    outer: 'text-muted-foreground bg-card border-border rounded-xl border p-8 text-center text-sm',
  },
  solverRuns: {
    tag: 'div',
    outer: 'rounded-xl border border-gray-200 bg-white p-10 text-center text-sm text-gray-500',
  },
  season: {
    tag: 'div',
    outer: 'card-lodge px-6 py-8 text-center',
    title: { tag: 'p', className: 'text-foreground text-base font-semibold' },
    detail: { tag: 'p', className: 'text-muted-foreground mt-1 text-sm' },
  },
  geoDashed: {
    tag: 'div',
    outer:
      'flex items-center justify-center rounded-lg border border-dashed border-stone-300 bg-stone-50/50 px-4 py-8 dark:border-stone-600 dark:bg-stone-900/20',
    title: { tag: 'span', className: 'text-sm text-stone-500 dark:text-stone-400' },
  },
  debug: {
    tag: 'div',
    outer:
      'card-lodge bg-parchment-100/30 dark:bg-bark-900/20 flex h-64 items-center justify-center',
    inner: 'text-muted-foreground flex flex-col items-center gap-4',
    iconTile: 'bg-bark-100 dark:bg-bark-800 flex h-14 w-14 items-center justify-center rounded-2xl',
    icon: 'text-bark-400 h-7 w-7',
    body: 'text-center',
    title: { tag: 'span', className: 'text-foreground text-sm font-semibold' },
    detail: { tag: 'p', className: 'mt-1 text-xs' },
  },
  debugList: {
    tag: 'div',
    outer:
      'card-lodge bg-parchment-100/30 dark:bg-bark-900/20 flex h-48 flex-col items-center justify-center gap-3',
    icon: 'text-bark-400 h-8 w-8',
    title: { tag: 'p', className: 'text-muted-foreground text-sm' },
  },
  velocity: {
    tag: 'div',
    outer: 'card-lodge p-4',
    title: { tag: 'p', className: 'text-muted-foreground text-sm' },
  },
  journey: {
    tag: 'div',
    outer: 'py-4 text-center',
    icon: 'text-muted-foreground/50 mx-auto mb-2 h-8 w-8',
    title: { tag: 'p', className: 'text-muted-foreground text-sm' },
  },
  allClear: {
    tag: 'div',
    outer: 'px-5 py-6 text-center',
    iconTile:
      'bg-forest-500/10 mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl',
    icon: 'text-forest-500 h-6 w-6',
    title: { tag: 'p', className: 'text-muted-foreground text-sm' },
  },
  geoCompare: {
    tag: 'div',
    outer: 'text-muted-foreground border-border border-t p-6 text-center text-sm',
  },
  compareHeld: {
    tag: 'p',
    outer:
      'bg-card border-border text-muted-foreground rounded-xl border border-dashed px-4 py-3.5 text-[13.5px] leading-normal print:hidden',
  },
  seasonNone: {
    tag: 'div',
    outer: 'card-lodge px-3 py-2 text-sm text-muted-foreground space-y-2',
    title: { tag: 'p', className: undefined },
  },
  seasonMissing: {
    tag: 'div',
    outer: 'card-lodge px-3 py-2 text-sm text-muted-foreground space-y-1 p-4',
    title: { tag: 'p', className: undefined },
  },
  pipeline: {
    tag: 'div',
    outer: 'card-lodge flex flex-col items-center justify-center gap-4 p-12',
    icon: 'text-muted-foreground h-12 w-12',
    title: { tag: 'p', className: 'text-muted-foreground text-sm' },
  },
  debugDetail: {
    tag: 'div',
    outer:
      'card-lodge bg-parchment-100/30 dark:bg-bark-900/20 flex h-96 items-center justify-center',
    inner: 'text-muted-foreground flex flex-col items-center gap-4',
    iconTile: 'bg-bark-100 dark:bg-bark-800 flex h-16 w-16 items-center justify-center rounded-2xl',
    icon: 'text-bark-400 h-8 w-8',
    title: { tag: 'span', className: 'text-foreground text-sm font-semibold' },
  },
  debugRuns: {
    tag: 'div',
    outer: 'card-lodge bg-parchment-100/30 dark:bg-bark-900/20 p-4 text-center',
    title: { tag: 'p', className: 'text-muted-foreground text-sm' },
  },
  intents: {
    tag: 'div',
    outer: 'text-muted-foreground dark:bg-bark-800/50 rounded-lg bg-white/50 p-3 text-sm italic',
  },
  compare: {
    tag: 'div',
    outer: 'card-lodge p-12 text-center',
    iconTile:
      'bg-forest-100 dark:bg-forest-900/30 mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full',
    icon: 'text-forest-500 h-10 w-10',
    title: { tag: 'h2', className: 'font-display text-foreground mb-3 text-2xl font-bold' },
    detail: { tag: 'p', className: 'text-muted-foreground mx-auto max-w-md' },
  },
  camper: {
    tag: 'div',
    outer: 'card-lodge p-6',
    title: { tag: 'div', className: 'text-muted-foreground text-center' },
  },
  held: {
    tag: 'div',
    outer:
      'border-border bg-card text-muted-foreground rounded-xl border border-dashed px-4 py-3.5 text-[13.5px] leading-normal',
  },
} as const satisfies Record<string, PanelLook>

export type EmptyPanelVariant = keyof typeof EMPTY_PANEL

/** The mark a failed panel draws (the variant fixes it): AlertCircle, AlertTriangle or RefreshCw. */
export type ErrorIconKind = 'circle' | 'triangle' | 'refresh'
export type ErrorPanelLook = PanelLook & { iconKind?: ErrorIconKind }

export const ERROR_PANEL = {
  config: {
    tag: 'div',
    outer:
      'rounded-xl border border-red-200 bg-red-50 p-4 text-center sm:p-6 dark:border-red-800 dark:bg-red-950/30',
    iconKind: 'circle',
    icon: 'mx-auto mb-2 h-6 w-6 text-red-500 sm:h-8 sm:w-8 dark:text-red-400',
    title: { tag: 'p', className: 'text-sm text-red-700 dark:text-red-300' },
  },
  centerIcon: {
    tag: 'div',
    outer: 'flex items-center justify-center py-8 text-red-600 dark:text-red-400',
    iconKind: 'circle',
    icon: 'mr-2 h-5 w-5',
    title: { tag: 'span', className: 'text-sm' },
  },
  debug: {
    tag: 'div',
    outer:
      'card-lodge bg-parchment-100/30 dark:bg-bark-900/20 flex h-48 flex-col items-center justify-center gap-3',
    iconKind: 'circle',
    icon: 'h-8 w-8 text-red-500',
    title: { tag: 'p', className: 'text-sm text-red-700 dark:text-red-300' },
  },
  sheets: {
    tag: 'div',
    outer: 'rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-950/30',
    inner: 'flex items-center gap-2',
    iconKind: 'circle',
    icon: 'h-4 w-4 flex-shrink-0 text-red-600 dark:text-red-400',
    title: { tag: 'p', className: 'text-sm text-red-600 dark:text-red-400' },
  },
  login: {
    tag: 'div',
    outer:
      'rounded-xl border border-red-200 bg-red-50 p-5 dark:border-red-800/50 dark:bg-red-900/20',
    inner: 'flex gap-3',
    body: 'flex-1',
    iconKind: 'circle',
    icon: 'mt-0.5 h-5 w-5 flex-shrink-0 text-red-600 dark:text-red-400',
    title: { tag: 'h3', className: 'mb-1 font-semibold text-red-800 dark:text-red-200' },
    detail: { tag: 'p', className: 'mb-4 text-sm text-red-700 dark:text-red-300' },
  },
  manage: {
    tag: 'div',
    outer:
      'rounded-xl border border-red-200 bg-red-50 p-4 sm:p-6 dark:border-red-800 dark:bg-red-950/30',
    inner: 'flex items-start gap-3',
    body: 'min-w-0 flex-1',
    iconKind: 'circle',
    icon: 'mt-0.5 h-5 w-5 flex-shrink-0 text-red-600 dark:text-red-400',
    title: {
      tag: 'h3',
      className: 'font-display text-sm font-bold text-red-800 sm:text-base dark:text-red-200',
    },
    detail: { tag: 'p', className: 'mt-1 text-sm text-red-600 dark:text-red-400' },
  },
  boundary: {
    tag: 'div',
    outer: 'w-full max-w-md rounded-lg bg-red-50 p-6 dark:bg-red-900/20',
    inner: 'flex items-start gap-3',
    body: 'flex-1',
    iconKind: 'triangle',
    icon: 'mt-0.5 h-6 w-6 flex-shrink-0 text-red-600 dark:text-red-400',
    title: { tag: 'h2', className: 'mb-2 text-lg font-semibold text-red-800 dark:text-red-200' },
    detail: { tag: 'p', className: 'mb-4 text-sm text-red-700 dark:text-red-300' },
  },
  update: {
    tag: 'div',
    outer: 'w-full max-w-md rounded-lg bg-blue-50 p-6 dark:bg-blue-900/20',
    inner: 'flex items-start gap-3',
    body: 'flex-1',
    iconKind: 'refresh',
    icon: 'mt-0.5 h-6 w-6 flex-shrink-0 text-blue-600 dark:text-blue-400',
    title: { tag: 'h2', className: 'mb-2 text-lg font-semibold text-blue-800 dark:text-blue-200' },
    detail: { tag: 'p', className: 'mb-4 text-sm text-blue-700 dark:text-blue-300' },
  },
  lodge: {
    tag: 'div',
    outer: 'card-lodge border-destructive/50 bg-destructive/5 p-6',
    title: { tag: 'p', className: 'text-destructive text-sm font-medium' },
  },
  groups: {
    tag: 'div',
    outer: 'p-6 text-center',
    iconKind: 'triangle',
    icon: 'text-destructive mx-auto mb-4 h-12 w-12',
    title: { tag: 'p', className: 'text-destructive mb-2 font-medium' },
    detail: { tag: 'p', className: 'text-muted-foreground text-sm' },
  },
  alert: {
    tag: 'div',
    outer:
      'flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700',
    iconKind: 'circle',
    icon: 'h-4 w-4',
  },
  solverRuns: {
    tag: 'div',
    outer:
      'flex items-center justify-center rounded-xl border border-red-200 bg-red-50 py-12 text-red-700',
    iconKind: 'circle',
    icon: 'mr-2 h-6 w-6',
  },
  summary: {
    tag: 'div',
    outer: 'text-destructive flex items-center gap-2 py-2 text-sm',
    iconKind: 'circle',
    icon: 'h-4 w-4 flex-shrink-0',
  },
  geoDashed: {
    tag: 'div',
    outer:
      'flex items-center justify-center rounded-lg border border-dashed border-red-300 bg-red-50/50 px-4 py-8 dark:border-red-800 dark:bg-red-950/20',
    title: { tag: 'span', className: 'text-sm text-red-500 dark:text-red-400' },
  },
  popout: {
    tag: 'div',
    outer: 'p-6',
    title: { tag: 'h1', className: 'text-lg font-semibold text-red-700' },
    detail: { tag: 'p', className: 'mt-1 text-sm text-stone-600' },
  },
  popoutPlain: {
    tag: 'div',
    outer: 'p-6',
    title: { tag: 'h1', className: 'text-lg font-semibold' },
    detail: { tag: 'p', className: 'text-sm text-stone-600' },
  },
  camperDetail: {
    tag: 'div',
    outer: 'm-4 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800',
    title: { tag: 'p', className: undefined },
  },
  camperDetailDocked: {
    tag: 'div',
    outer:
      'fixed inset-y-0 right-0 z-50 m-4 max-w-md rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800',
    title: { tag: 'p', className: undefined },
  },
  parentInput: {
    tag: 'div',
    outer:
      'rounded-r-lg border-l-2 border-red-400 bg-red-50/60 px-3 py-2 text-sm text-red-900 dark:border-red-500/60 dark:bg-red-900/20 dark:text-red-200',
  },
} as const satisfies Record<string, ErrorPanelLook>

export type ErrorPanelVariant = keyof typeof ERROR_PANEL
