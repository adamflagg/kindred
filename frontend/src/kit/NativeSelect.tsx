import type { ComponentPropsWithRef } from 'react'

import { KIT_FIELD_SELECT } from './tokens'

/**
 * Native selects, one look per dress. PROVISIONAL (kit capture 05): each look is the class
 * string a call site wore before capture, kept as-is (missing dark: partners included), but `field`: every select that
 * sits beside a field, drawn to match it (#3799).
 */
export type NativeSelectLook =
  'field' | 'chartZoom' | 'forecastWeek' | 'compareYear' | 'syncControl' | 'auditPerson'

const LOOKS: Record<NativeSelectLook, { readonly select: string }> = {
  field: { select: KIT_FIELD_SELECT },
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
  const classes = [LOOKS[look].select, className].filter(Boolean).join(' ')
  return (
    <select {...select} className={classes}>
      {children}
    </select>
  )
}
