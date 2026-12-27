import type { ComponentPropsWithRef } from 'react'
import { ChevronDown } from 'lucide-react'

import { KIT_FIELD_SELECT } from './tokens'

/**
 * Native selects, one look per dress. PROVISIONAL (kit capture 05): each look is the class
 * string a call site wore before capture, kept as-is (missing dark: partners included), but `field`: every select that
 * sits beside a field, drawn to match it (#3799).
 */
export type NativeSelectLook =
  | 'field'
  | 'solverFilter'
  | 'chartZoom'
  | 'forecastWeek'
  | 'compareYear'
  | 'parseFilter'
  | 'runSelect'
  | 'syncControl'
  | 'auditPerson'

const LOOKS: Record<NativeSelectLook, { readonly select: string; readonly chevron?: string }> = {
  field: { select: KIT_FIELD_SELECT },
  solverFilter: {
    select: 'rounded-lg border border-gray-200 bg-white px-3 py-1.5',
  },
  chartZoom: {
    select: 'border-border bg-card text-foreground rounded border px-2 py-1 text-xs',
  },
  forecastWeek: {
    select:
      'border-border bg-background text-foreground focus:ring-primary rounded-lg border px-2 py-1 text-sm focus:ring-1 focus:outline-none',
  },
  compareYear: {
    select:
      'border-border bg-background text-foreground focus:ring-primary rounded-lg border px-3 py-1.5 text-sm focus:ring-2 focus:outline-none',
  },
  parseFilter: {
    select:
      'dark:bg-bark-800 border-bark-200 dark:border-bark-700 hover:border-forest-400 dark:hover:border-forest-600 focus:ring-forest-500/20 focus:border-forest-500 cursor-pointer appearance-none rounded-xl border-2 bg-white py-2.5 pr-9 pl-4 text-sm font-medium transition-all duration-200 focus:ring-2 focus:outline-none',
    chevron: 'text-bark-400 pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2',
  },
  runSelect: {
    select:
      'border-bark-300 bg-parchment-50 text-foreground dark:border-bark-600 dark:bg-bark-800 rounded-lg border px-3 py-2 text-sm focus:ring-2 focus:ring-amber-500/50 focus:outline-none',
  },
  syncControl: {
    select:
      'bg-background focus:ring-primary/20 cursor-pointer rounded-lg border-none px-3 py-2 text-sm font-medium focus:ring-2 focus:outline-none',
  },
  auditPerson: {
    select:
      'bg-background border-border rounded-lg border px-3 py-2 text-sm font-medium focus:outline-none',
  },
}

export interface NativeSelectProps extends Omit<ComponentPropsWithRef<'select'>, 'className'> {
  readonly look: NativeSelectLook
  /** Layout only (w-full, min-w-[140px], mt-1.5, flex-1, shrink-0, w-20, w-[4.25rem]). */
  readonly className?: string
}

export function NativeSelect({ look, className, children, ...select }: NativeSelectProps) {
  const { select: base, chevron } = LOOKS[look]
  const classes = [base, className].filter(Boolean).join(' ')
  const el = (
    <select {...select} className={classes}>
      {children}
    </select>
  )
  if (!chevron) return el
  return (
    <div className="relative">
      {el}
      <ChevronDown className={chevron} />
    </div>
  )
}
