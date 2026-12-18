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
