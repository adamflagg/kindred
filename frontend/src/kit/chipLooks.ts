/**
 * Captured looks (C1, provisional): today's chips exactly, missing dark partners included.
 * Do not tidy; C2 merges them.
 *
 * Two axes. A SHAPE is every non-colour token (size, radius, padding, weight, layout); a TONE is every
 * colour token (bg-*, text-<colour>, border-<colour>, dark:*, hover colour). Keys spell their tokens so two
 * near-identical looks read as near-identical names. Composed by `kit/Chip.tsx`.
 */

export const CHIP_SHAPES = {
  'full-0x0-inherit+animate-pulse+h-2+w-2': 'h-2 w-2 animate-pulse rounded-full',
  'full-0x0-inherit+animate-pulse+h-2.5+w-2.5': 'h-2.5 w-2.5 animate-pulse rounded-full',
  'full-0x0-inherit+h-2+w-2': 'h-2 w-2 rounded-full',
  'full-0x0-xs-b+f+h-4+justify-center+tnum+w-4':
    'inline-flex h-4 w-4 items-center justify-center rounded-full text-xs font-bold tabular-nums',
  'full-0x0-xs-b+f+h-5+justify-center+w-5':
    'inline-flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold',
  'full-1.5x0-10-b+f+border+cursor-pointer+justify-center':
    'inline-flex cursor-pointer items-center justify-center rounded-full border px-1.5 text-[10px] font-bold',
  'full-1.5x0-10-b+f+border+justify-center':
    'inline-flex items-center justify-center rounded-full border px-1.5 text-[10px] font-bold',
  'full-1.5x0.5-10-b': 'rounded-full px-1.5 py-0.5 text-[10px] font-bold',
  'full-1.5x0.5-10-m': 'rounded-full px-1.5 py-0.5 text-[10px] font-medium',
  'full-1.5x0.5-10-sb+f+gap-0.5+nowrap':
    'inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap',
  'full-1.5x0.5-10-sb+sm-px-2+sm-text-xs':
    'rounded-full px-1.5 py-0.5 text-[10px] font-semibold sm:px-2 sm:text-xs',
  'full-1.5x0.5-xs': 'rounded-full px-1.5 py-0.5 text-xs',
  'full-1.5x0.5-xs-m': 'rounded-full px-1.5 py-0.5 text-xs font-medium',
  'full-1.5x0.5-xs-m+border': 'rounded-full border px-1.5 py-0.5 text-xs font-medium',
  'full-1.5x0.5-xs-sb': 'rounded-full px-1.5 py-0.5 text-xs font-semibold',
  'full-1.5x0.5-xs-sb+f+nowrap':
    'inline-flex items-center rounded-full px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap',
  'full-1.5xpx-10-sb+f+border+gap-1+nowrap':
    'inline-flex items-center gap-1 rounded-full border px-1.5 py-px font-semibold whitespace-nowrap text-[10px]',
  'full-1.5xpx-10.5-m': 'rounded-full px-1.5 py-px text-[10.5px] font-medium',
  'full-1.5xpx-10.5-sb+f+border+gap-1+nowrap':
    'inline-flex items-center gap-1 rounded-full border px-1.5 py-px font-semibold whitespace-nowrap text-[10.5px]',
  'full-1x0-xs-b+f+h-5+justify-center+min-w-20':
    'inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-xs font-bold',
  'full-2.5x0.5-xs-m': 'rounded-full px-2.5 py-0.5 text-xs font-medium',
  'full-2.5x0.5-xs-m+border': 'rounded-full border px-2.5 py-0.5 text-xs font-medium',
  'full-2.5x0.5-xs-m+f+gap-1.5':
    'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium',
  'full-2.5x1-xs-m': 'rounded-full px-2.5 py-1 text-xs font-medium',
  'full-2.5x1-xs-sb': 'rounded-full px-2.5 py-1 text-xs font-semibold',
  'full-2.5x1-xs-sb+f+capitalize+gap-1':
    'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold capitalize',
  'full-2x0-xs-b+border': 'rounded-full border px-2 text-xs font-bold',
  'full-2x0.5-10+f+border+gap-1':
    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]',
  'full-2x0.5-10-m+f+border':
    'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium',
  'full-2x0.5-10-sb': 'rounded-full px-2 py-0.5 text-[10px] font-semibold',
  'full-2x0.5-xs': 'rounded-full px-2 py-0.5 text-xs',
  'full-2x0.5-xs-b': 'rounded-full px-2 py-0.5 text-xs font-bold',
  'full-2x0.5-xs-m': 'rounded-full px-2 py-0.5 text-xs font-medium',
  'full-2x0.5-xs-m+f': 'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
  'full-2x0.5-xs-m+f+border+gap-0.5+pl-2.5+pr-1':
    'inline-flex items-center gap-0.5 border py-0.5 pr-1 pl-2.5 rounded-full px-2 py-0.5 text-xs font-medium',
  'full-2x0.5-xs-m+f+gap-0.5':
    'inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-medium',
  'full-2x0.5-xs-m+f+gap-1':
    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
  'full-2x0.5-xs-m+f+gap-1+transition-colors':
    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium transition-colors',
  'full-2x0.5-xs-m+f+nowrap':
    'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
  'full-2x0.5-xs-m+font-sans': 'rounded-full px-2 py-0.5 text-xs font-medium font-sans',
  'full-2x0.5-xs-m+inline-block': 'inline-block rounded-full px-2 py-0.5 text-xs font-medium',
  'full-2x0.5-xs-m+tnum': 'rounded-full px-2 py-0.5 text-xs font-medium tabular-nums',
  'full-2x0.5-xs-sb': 'rounded-full px-2 py-0.5 text-xs font-semibold',
  'full-2x0.5-xs-sb+border': 'rounded-full border px-2 py-0.5 text-xs font-semibold',
  'full-2x0.5-xs-sb+f': 'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold',
  'full-2x0.5-xs-sb+f+cursor-pointer+gap-1+hover-opacity-80+transition-opacity':
    'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold gap-1 cursor-pointer transition-opacity hover:opacity-80',
  'full-2x0.5-xs-sb+f+gap-1':
    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold',
  'full-2x0.5-xs-sb+tnum': 'rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
  'full-2x1-xs-m+f+backdrop-blur-sm+bg-opacity-20':
    'inline-flex rounded-full px-2 py-1 text-xs font-medium bg-opacity-20 backdrop-blur-sm',
  'full-2x1-xs-m+f+gap-1':
    'inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium',
  'full-2x1-xs-m+flex': 'flex items-center rounded-full px-2 py-1 text-xs font-medium',
  'full-3x1-xs-sb+hover-opacity-90+shadow-md+transition':
    'rounded-full px-3 py-1 text-xs font-semibold shadow-md transition hover:opacity-90',
  'full-9xpx-11.5-sb+f+leading-1.5+nowrap':
    'inline-flex items-center whitespace-nowrap rounded-full px-[9px] py-px text-[11.5px] leading-[1.5] font-semibold',
  'lg-2.5x1-sm+border+flex+gap-1.5':
    'flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm',
  'lg-2.5x1-xs-sb+f+border+gap-1.5+justify-center+w-70':
    'inline-flex w-[70px] items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold',
  'lg-2x0.5-xs-sb+f+border+gap-1':
    'inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-semibold',
  'lg-2x1-xs-m+f+gap-1.5':
    'inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium',
  'lg-2x1-xs-sb+f': 'inline-flex rounded-lg px-2 py-1 text-xs font-semibold',
  'lg-2x1-xs-sb+f+gap-1':
    'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold',
  'lg-3x1.5-sm-m+border': 'items-center rounded-lg border px-3 py-1.5 text-sm font-medium',
  'lg-3x1.5-sm-sb+f+border+duration-150+gap-1.5+hover-shadow-md+transition-all':
    'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-semibold transition-all duration-150 hover:shadow-md',
  'lg-3x1.5-sm-sb+f+border+gap-1.5':
    'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-semibold',
  'md-1.5x0-xs': 'rounded-md px-1.5 text-xs',
  'md-1.5x0-xs-m+f+leading-18+nowrap':
    'inline-flex items-center rounded-md px-1.5 text-xs leading-[18px] font-medium whitespace-nowrap',
  'md-1.5x0.5-10-sb+f': 'inline-flex rounded-md px-1.5 py-0.5 text-[10px] font-semibold',
  'md-1.5x0.5-10-xb+upper': 'rounded-md px-1.5 py-0.5 text-[10px] font-extrabold uppercase',
  'md-1.5xpx-xs-m': 'rounded-md px-1.5 py-px text-xs font-medium',
  'md-2x0.5-10-sb+f': 'inline-flex rounded-md px-2 py-0.5 text-[10px] font-semibold',
  'md-2x0.5-12.5-m+leading-18+nowrap':
    'rounded-md px-2 py-0.5 text-[12.5px] leading-[18px] font-medium whitespace-nowrap',
  'md-2x0.5-xs+mono': 'rounded-md px-2 py-0.5 font-mono text-xs',
  'md-2x0.5-xs-m+f': 'inline-flex rounded-md px-2 py-0.5 text-xs font-medium',
  'md-2x0.5-xs-m+f+border': 'inline-flex rounded-md border px-2 py-0.5 text-xs font-medium',
  'md-2x0.5-xs-sb': 'rounded-md px-2 py-0.5 text-xs font-semibold',
  'md-2x0.5-xs-sb+f': 'inline-flex rounded-md px-2 py-0.5 text-xs font-semibold',
  'md-2x0.5-xs-sb+f+gap-1':
    'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold',
  'md-2x0.5-xs-sb+f+tnum': 'inline-flex rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums',
  'md-2x1-inherit+border+flex+gap-1.5': 'flex items-center gap-1.5 rounded-md border px-2 py-1',
  'r-1.5x0-10-b+leading-4': 'rounded px-1.5 text-[10px] leading-4 font-bold',
  'r-1.5x0-10-b+leading-4+tracking-0.04em+upper':
    'rounded px-1.5 text-[10px] leading-4 font-bold tracking-[0.04em] uppercase',
  'r-1.5x0.5-10-b': 'rounded px-1.5 py-0.5 font-bold text-[10px]',
  'r-1.5x0.5-10-b+tracking-wider+upper':
    'rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider uppercase',
  'r-1.5x0.5-10-m+nowrap': 'rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap',
  'r-1.5x0.5-10-sb+f': 'inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold',
  'r-1.5x0.5-10-sb+f+gap-1':
    'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold',
  'r-1.5x0.5-10.5': 'rounded px-1.5 py-0.5 text-[10.5px]',
  'r-1.5x0.5-10.5+font-sans+normal-case+tracking-normal':
    'rounded px-1.5 py-0.5 font-sans text-[10.5px] tracking-normal normal-case',
  'r-1.5x0.5-9-b': 'rounded px-1.5 py-0.5 font-bold text-[9px]',
  'r-1.5x0.5-inherit': 'rounded px-1.5 py-0.5',
  'r-1.5x0.5-inherit+f+gap-0.5': 'inline-flex items-center gap-0.5 rounded px-1.5 py-0.5',
  'r-1.5x0.5-xs': 'rounded px-1.5 py-0.5 text-xs',
  'r-1.5x0.5-xs+italic': 'rounded px-1.5 py-0.5 text-xs italic',
  'r-1.5x0.5-xs+mono': 'rounded px-1.5 py-0.5 font-mono text-xs',
  'r-1.5x0.5-xs-m': 'rounded px-1.5 py-0.5 text-xs font-medium',
  'r-1.5x0.5-xs-m+f': 'inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium',
  'r-1.5x0.5-xs-m+f+gap-1':
    'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium',
  'r-1.5xpx-inherit': 'rounded px-1.5 py-px',
  'r-1x0-10.5-b+align-1+border+border-current':
    'rounded border border-current px-1 align-[1px] text-[10.5px] font-bold',
  'r-1x0.5-10-b+leading-none': 'rounded px-1 py-0.5 leading-none font-bold text-[10px]',
  'r-1x0.5-9-b': 'rounded px-1 py-0.5 text-[9px] font-bold',
  'r-1x0.5-9-b+f+leading-none': 'inline-flex rounded px-1 py-0.5 text-[9px] leading-none font-bold',
  'r-1x0.5-9-b+leading-none': 'rounded px-1 py-0.5 leading-none font-bold text-[9px]',
  'r-1x0.5-xs': 'rounded px-1 py-0.5 text-xs',
  'r-1x0.5-xs-m': 'rounded px-1 py-0.5 text-xs font-medium',
  'r-2x0.5-10-sb+f+gap-1.5':
    'inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[10px] font-semibold',
  'r-2x0.5-10-sb+f+tracking-wide+upper':
    'inline-flex items-center rounded px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase',
  'r-2x0.5-11-sb': 'rounded px-2 py-0.5 text-[11px] font-semibold',
  'r-2x0.5-xs': 'rounded px-2 py-0.5 text-xs',
  'r-2x0.5-xs+border': 'rounded border px-2 py-0.5 text-xs',
  'r-2x0.5-xs-sb+f+tracking-wide+upper':
    'inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold tracking-wide uppercase',
  'r-2x1-inherit': 'rounded px-2 py-1',
  'r-2x1-xs': 'rounded px-2 py-1 text-xs',
  'r-3x1-inherit': 'rounded px-3 py-1',
} as const satisfies Record<string, string>

export type ChipShape = keyof typeof CHIP_SHAPES

export const CHIP_TONES = {
  'amber-100.amber-700.b-amber-300.d-amber-950_50.amber-300':
    'border-amber-300 bg-amber-100 text-amber-700 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
  'amber-100.amber-700.d-amber-900.amber-300':
    'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300',
  'amber-100.amber-700.d-amber-900_30.amber-300':
    'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300',
  'amber-100.amber-700.d-amber-900_30.amber-400':
    'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  'amber-100.amber-700.d-amber-900_40.amber-300':
    'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  'amber-100.amber-700.d-amber-900_40.amber-400':
    'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400',
  'amber-100.amber-700.d-amber-900_50.amber-300':
    'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300',
  'amber-100.amber-800.b-amber-200.d-amber-900_40.amber-300':
    'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-700',
  'amber-100.amber-800.b-amber-300.d-amber-900_40.amber-200.bw':
    'border border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-700 dark:bg-amber-900/40 dark:text-amber-200',
  'amber-100.amber-800.d-amber-900_30.amber-300':
    'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  'amber-100.amber-800.d-amber-900_30.amber-400':
    'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  'amber-100.amber-800.d-amber-900_40.amber-200':
    'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  'amber-100.amber-800.d-amber-900_40.amber-300':
    'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  'amber-100.amber-800.d-amber-900_50.amber-300':
    'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300',
  'amber-100.amber-800.d-amber-950_40.amber-300':
    'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  'amber-100.amber-800.nodark': 'bg-amber-100 text-amber-800',
  'amber-100.amber-900.b-amber-400.nodark.hov':
    'border-amber-400 bg-amber-100 text-amber-900 hover:bg-amber-200',
  'amber-200.amber-800.d-amber-800.amber-200':
    'bg-amber-200 text-amber-800 dark:bg-amber-800 dark:text-amber-200',
  'amber-200.amber-900.nodark': 'bg-amber-200 text-amber-900',
  'amber-400.white.nodark': 'bg-amber-400 text-white',
  'amber-50.amber-700.b-amber-200.d-amber-900_30.amber-300':
    'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  'amber-50.amber-700.b-amber-200.nodark': 'border-amber-200 bg-amber-50 text-amber-700',
  'amber-50.amber-700.d-amber-900_30.amber-300':
    'text-amber-700 bg-amber-50 dark:text-amber-300 dark:bg-amber-900/30',
  'amber-50.amber-800.b-amber-400.d-amber-900_30.amber-400':
    'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-600 dark:bg-amber-900/30 dark:text-amber-400',
  'amber-50.amber-900.b-amber-200.d-amber-900_20.amber-200':
    'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200',
  'amber-50.amber-900.nodark': 'bg-amber-50 text-amber-900',
  'amber-400.noink.d-amber-500.noink': 'bg-amber-400 dark:bg-amber-500',
  'amber-500.noink.nodark': 'bg-amber-500',
  'amber-500.white.nodark': 'bg-amber-500 text-white',
  'amber-500_10.amber-600.d-nobg.amber-400': 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  'amber-500_15.amber-600.nodark': 'bg-amber-500/15 text-amber-600',
  'background.foreground.nodark': 'bg-background text-foreground',
  'bark-100.bark-600.d-bark-700.bark-300':
    'bg-bark-100 text-bark-600 dark:bg-bark-700 dark:text-bark-300',
  'bark-100.bark-600.d-bark-800.bark-400':
    'bg-bark-100 text-bark-600 dark:bg-bark-800 dark:text-bark-400',
  'bark-100.bark-700.d-bark-800_30.bark-400':
    'bg-bark-100 dark:bg-bark-800/30 text-bark-700 dark:text-bark-400',
  'bark-100.bark-800.d-bark-900_40.bark-200':
    'bg-bark-100 text-bark-800 dark:bg-bark-900/40 dark:text-bark-200',
  'bark-100.muted-foreground.d-bark-800.noink':
    'bg-bark-100 dark:bg-bark-800 text-muted-foreground',
  'bark-50.bark-700.d-bark-900_30.bark-300':
    'text-bark-700 bg-bark-50 dark:text-bark-300 dark:bg-bark-900/30',
  'blue-100.blue-700.d-blue-900.blue-300':
    'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300',
  'blue-100.blue-700.d-blue-900_40.blue-300':
    'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  'blue-100.blue-800.d-blue-900_30.blue-300':
    'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
  'blue-100.blue-800.nodark.pulse': 'bg-blue-100 text-blue-800 animate-pulse',
  'blue-50.blue-600.d-blue-950_30.blue-400':
    'bg-blue-50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400',
  'blue-50.blue-900.nodark': 'bg-blue-50 text-blue-900',
  'blue-500.noink.nodark': 'bg-blue-500',
  'destructive_15.destructive.nodark': 'bg-destructive/15 text-destructive',
  'emerald-100.emerald-700.b-emerald-300.d-emerald-950_50.emerald-300':
    'border-emerald-300 bg-emerald-100 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
  'emerald-100.emerald-700.d-emerald-900.emerald-200':
    'bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-200',
  'emerald-100.emerald-700.d-emerald-900_30.emerald-300':
    'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300',
  'emerald-100.emerald-700.d-emerald-900_40.emerald-300':
    'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  'emerald-100.emerald-700.d-emerald-900_40.emerald-400':
    'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-400',
  'emerald-100.emerald-800.b-emerald-200.d-emerald-900_40.emerald-300':
    'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-700',
  'emerald-100.emerald-800.d-emerald-950_40.emerald-300':
    'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
  'emerald-100.noink.d-emerald-900_35.noink': 'bg-emerald-100 dark:bg-emerald-900/35',
  'emerald-50.emerald-700.b-emerald-200.d-emerald-900_30.emerald-300':
    'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
  'emerald-50.emerald-700.nodark': 'bg-emerald-50 text-emerald-700',
  'emerald-50.emerald-800.b-emerald-200.d-emerald-950_40.emerald-300.hov':
    'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
  'emerald-50.emerald-900.b-emerald-200.d-emerald-900_20.emerald-200':
    'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-200',
  'emerald-50.emerald-900.nodark': 'bg-emerald-50 text-emerald-900',
  'emerald-600_15.emerald-700.d-nobg.emerald-400':
    'bg-emerald-600/15 text-emerald-700 dark:text-emerald-400',
  'forest-100.forest-700.d-forest-800.forest-300':
    'bg-forest-100 text-forest-700 dark:bg-forest-800 dark:text-forest-300',
  'forest-100.forest-700.d-forest-900_30.forest-300':
    'bg-forest-100 text-forest-700 dark:bg-forest-900/30 dark:text-forest-300',
  'forest-100.forest-700.d-forest-900_30.forest-400':
    'bg-forest-100 dark:bg-forest-900/30 text-forest-700 dark:text-forest-400',
  'forest-100.forest-700.d-forest-900_40.forest-400':
    'bg-forest-100 text-forest-700 dark:bg-forest-900/40 dark:text-forest-400',
  'forest-100.forest-700.d-forest-900_50.forest-300':
    'bg-forest-100 dark:bg-forest-900/50 text-forest-700 dark:text-forest-300',
  'forest-100.forest-800.d-forest-900_40.forest-200':
    'bg-forest-100 text-forest-800 dark:bg-forest-900/40 dark:text-forest-200',
  'forest-200_60.forest-900.d-forest-800_60.forest-100':
    'bg-forest-200/60 text-forest-900 dark:bg-forest-800/60 dark:text-forest-100',
  'forest-50.forest-700.d-forest-900_30.forest-300':
    'text-forest-700 bg-forest-50 dark:text-forest-300 dark:bg-forest-900/30',
  'forest-500_15.forest-600.nodark': 'bg-forest-500/15 text-forest-600',
  'forest-50_70.forest-600.d-forest-900_20.forest-400':
    'text-forest-600 bg-forest-50/70 dark:text-forest-400 dark:bg-forest-900/20',
  'forest-600.white.nodark': 'bg-forest-600 text-white',
  'gray-100.gray-700.d-gray-800.gray-300':
    'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  'gray-100.gray-700.nodark': 'bg-gray-100 text-gray-700',
  'gray-200.gray-700.nodark': 'bg-gray-200 text-gray-700',
  'gray-50.gray-500.b-gray-200.nodark': 'border-gray-200 bg-gray-50 text-gray-500',
  'gray-500.white.nodark': 'bg-gray-500 text-white',
  'green-100.green-700.d-green-900.green-300':
    'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300',
  'green-100.green-700.d-green-900_30.green-400':
    'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
  'green-100.green-700.d-green-900_40.green-300':
    'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  'green-100.green-700.d-green-900_50.green-300':
    'bg-green-100 text-green-700 dark:bg-green-900/50 dark:text-green-300',
  'green-100.green-800.nodark': 'bg-green-100 text-green-800',
  'green-50.green-600.d-green-950_30.green-400':
    'bg-green-50 dark:bg-green-950/30 text-green-600 dark:text-green-400',
  'green-50.green-800.b-green-300.nodark.hov':
    'border-green-300 bg-green-50 text-green-800 hover:bg-green-100',
  'green-500.noink.nodark': 'bg-green-500',
  'green-600.white.nodark': 'bg-green-600 text-white',
  'indigo-100.indigo-800.b-indigo-200.d-indigo-900_40.indigo-300':
    'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-700',
  'indigo-100.indigo-800.d-indigo-900_40.indigo-300':
    'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300',
  'indigo-100.indigo-800.d-indigo-950_50.indigo-300':
    'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300',
  'muted.foreground.nodark': 'bg-muted text-foreground',
  'muted.muted-foreground.b-border.nodark': 'border-border bg-muted text-muted-foreground',
  'muted.muted-foreground.nodark': 'bg-muted text-muted-foreground',
  'muted_40.muted-foreground.b-border.nodark': 'border-border bg-muted/40 text-muted-foreground',
  'muted_40.muted-foreground.nodark.hov':
    'bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground',
  'nobg.green-700.d-nobg.green-300': 'text-green-700 dark:text-green-300',
  'nobg.muted-foreground.b-border.nodark': 'border-border text-muted-foreground',
  'nobg.muted-foreground.b-border.nodark.bw': 'border-border text-muted-foreground border',
  'nobg.red-600.d-nobg.red-400': 'text-red-600 dark:text-red-400',
  'nobg.white.nodark': 'text-white',
  'orange-100.orange-700.d-orange-900_50.orange-300':
    'text-orange-700 dark:text-orange-300 bg-orange-100 dark:bg-orange-900/50',
  'orange-100.orange-800.d-orange-900_30.orange-300':
    'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300',
  'orange-100.orange-800.nodark': 'bg-orange-100 text-orange-800',
  'orange-200_80.orange-900.nodark': 'bg-orange-200/80 text-orange-900',
  'orange-50.orange-600.d-orange-950_30.orange-400':
    'bg-orange-50 dark:bg-orange-950/30 text-orange-600 dark:text-orange-400',
  'orange-500.noink.nodark.pulse': 'animate-pulse bg-orange-500',
  'pink-100.pink-800.d-pink-900_30.pink-300':
    'bg-pink-100 text-pink-800 dark:bg-pink-900/30 dark:text-pink-300',
  'pink-100.pink-800.nodark': 'bg-pink-100 text-pink-800',
  'pink-400_20.pink-200.nodark': 'bg-pink-400/20 text-pink-200',
  'pink-50.pink-700.b-pink-200.d-pink-900_40.pink-300':
    'bg-pink-50 dark:bg-pink-900/40 text-pink-700 dark:text-pink-300 border-pink-200 dark:border-pink-700',
  'primary.noink.nodark': 'bg-primary',
  'primary.primary-foreground.nodark': 'bg-primary text-primary-foreground',
  'primary_10.primary.b-primary_30.nodark': 'bg-primary/10 text-primary border-primary/30',
  'primary_10.primary.nodark': 'bg-primary/10 text-primary',
  'primary_12.primary.nodark': 'bg-primary/12 text-primary',
  'primary_12.primary.nodark.hov': 'bg-primary/12 text-primary hover:bg-primary/20',
  'primary_15.primary.nodark': 'bg-primary/15 text-primary',
  'primary_20.primary.nodark': 'bg-primary/20 text-primary',
  'purple-100.purple-700.d-purple-900.purple-300':
    'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300',
  'purple-100.purple-700.d-purple-900_30.purple-400':
    'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400',
  'purple-100.purple-700.d-purple-900_50.purple-300':
    'bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-300',
  'purple-100.purple-800.b-purple-200.nodark': 'border-purple-200 bg-purple-100 text-purple-800',
  'purple-100.purple-800.d-purple-900_30.purple-300':
    'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
  'purple-100.purple-800.nodark': 'bg-purple-100 text-purple-800',
  'purple-400_20.purple-200.nodark': 'bg-purple-400/20 text-purple-200',
  'purple-50.purple-700.b-purple-200.d-purple-900_40.purple-300':
    'bg-purple-50 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-700',
  'red-100.noink.d-red-900_35.noink': 'bg-red-100 dark:bg-red-900/35',
  'red-100.red-700.d-red-900_30.red-300':
    'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300',
  'red-100.red-700.d-red-900_30.red-400':
    'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
  'red-100.red-700.d-red-900_40.red-300':
    'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  'red-100.red-700.d-red-900_50.red-300':
    'text-red-700 dark:text-red-300 bg-red-100 dark:bg-red-900/50',
  'red-100.red-700.d-red-900_50.red-400':
    'bg-red-100 dark:bg-red-900/50 text-red-700 dark:text-red-400',
  'red-100.red-800.d-red-900_30.red-300':
    'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
  'red-100.red-800.d-red-950_40.red-300':
    'bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-300',
  'red-100.red-800.d-red-950_50.red-300':
    'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300',
  'red-100.red-800.nodark': 'bg-red-100 text-red-800',
  'red-100.red-900.b-red-400.nodark.hov': 'border-red-400 bg-red-100 text-red-900 hover:bg-red-200',
  'red-200.red-900.d-red-500_30.red-100':
    'bg-red-200 text-red-900 dark:bg-red-500/30 dark:text-red-100',
  'red-200.red-900.nodark': 'bg-red-200 text-red-900',
  'red-200_70.red-800.d-red-900_50.red-200':
    'bg-red-200/70 text-red-800 dark:bg-red-900/50 dark:text-red-200',
  'red-200_80.red-900.nodark': 'bg-red-200/80 text-red-900',
  'red-400.white.nodark': 'bg-red-400 text-white',
  'red-50.red-600.d-red-950_30.red-400':
    'bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400',
  'red-50.red-700.b-red-300.nodark.hov': 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100',
  'red-50.red-900.b-red-200.d-red-900_20.red-200':
    'border-red-200 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200',
  'red-50.red-900.nodark': 'bg-red-50 text-red-900',
  'red-500.noink.nodark.pulse': 'animate-pulse bg-red-500',
  'red-500_15.red-600.nodark': 'bg-red-500/15 text-red-600',
  'red-600.white.nodark': 'bg-red-600 text-white',
  'rose-100.rose-700.d-rose-900_30.rose-300':
    'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
  'rose-100.rose-700.d-rose-900_40.rose-300':
    'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300',
  'rose-100.rose-700.d-rose-900_40.rose-400':
    'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-400',
  'rose-100.rose-800.b-rose-200.d-rose-900_40.rose-300':
    'bg-rose-100 dark:bg-rose-900/40 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-700',
  'rose-50.rose-900.nodark': 'bg-rose-50 text-rose-900',
  'sky-100.sky-700.d-sky-900_35.sky-300':
    'bg-sky-100 text-sky-700 dark:bg-sky-900/35 dark:text-sky-300',
  'sky-100.sky-700.d-sky-900_40.sky-400':
    'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-400',
  'sky-100.sky-700.d-sky-900_50.sky-300':
    'text-sky-700 dark:text-sky-300 bg-sky-100 dark:bg-sky-900/50',
  'sky-100.sky-800.b-sky-200.d-sky-900_40.sky-300':
    'bg-sky-100 dark:bg-sky-900/40 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-700',
  'sky-100.sky-800.d-sky-950_40.sky-300':
    'bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300',
  'sky-200_60.sky-900.d-sky-900_50.sky-100':
    'bg-sky-200/60 text-sky-900 dark:bg-sky-900/50 dark:text-sky-100',
  'sky-400_20.sky-200.nodark': 'bg-sky-400/20 text-sky-200',
  'sky-50.sky-700.b-sky-200.d-sky-900_40.sky-300':
    'bg-sky-50 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-700',
  'slate-100.slate-600.d-slate-800.slate-300':
    'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800',
  'slate-100.slate-700.b-slate-200.d-slate-800_60.slate-300':
    'bg-slate-100 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-600',
  'slate-200.slate-800.d-slate-800.slate-200':
    'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
  'stone-100.stone-600.d-stone-800.stone-400':
    'bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-400',
  'stone-100.stone-700.b-stone-200.nodark': 'bg-stone-100 text-stone-700 border-stone-200',
  'stone-100.stone-700.d-stone-800.stone-300':
    'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300',
  'stone-100.stone-700.d-stone-900_30.stone-400':
    'bg-stone-100 text-stone-700 dark:bg-stone-900/30 dark:text-stone-400',
  'stone-100.stone-700.nodark': 'bg-stone-100 text-stone-700',
  'stone-200.stone-700.d-stone-800.stone-300':
    'bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300',
  'stone-200.stone-700.nodark': 'bg-stone-200 text-stone-700',
  'stone-300.noink.d-stone-600.noink': 'bg-stone-300 dark:bg-stone-600',
  'stone-50.stone-600.b-stone-200.d-stone-800_60.stone-300':
    'bg-stone-50 dark:bg-stone-800/60 text-stone-600 dark:text-stone-300 border-stone-200 dark:border-stone-600',
  'teal-100.teal-800.b-teal-200.d-teal-900_40.teal-300':
    'bg-teal-100 dark:bg-teal-900/40 text-teal-800 dark:text-teal-300 border-teal-200 dark:border-teal-700',
  'teal-400.noink.d-teal-500.noink': 'bg-teal-400 dark:bg-teal-500',
  'teal-50.teal-700.b-teal-200.d-teal-900_20.teal-300':
    'border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-800 dark:bg-teal-900/20 dark:text-teal-300',
  'violet-100.violet-700.d-violet-900_40.violet-400':
    'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-400',
  'violet-100.violet-800.b-violet-200.d-violet-900_40.violet-300':
    'bg-violet-100 dark:bg-violet-900/40 text-violet-800 dark:text-violet-300 border-violet-200 dark:border-violet-700',
  'violet-100.violet-800.d-violet-950_40.violet-300':
    'bg-violet-100 text-violet-800 dark:bg-violet-950/40 dark:text-violet-300',
  'white_20.noink.nodark': 'bg-white/20',
  'white_60.noink.d-black_20.noink': 'bg-white/60 dark:bg-black/20',
  'white_80.foreground.b-bark-200.d-bark-700_50.noink':
    'dark:bg-bark-700/50 text-foreground border-bark-200 dark:border-bark-600 bg-white/80',
  'yellow-100.yellow-800.nodark': 'bg-yellow-100 text-yellow-800',
} as const satisfies Record<string, string>

export type ChipTone = keyof typeof CHIP_TONES
