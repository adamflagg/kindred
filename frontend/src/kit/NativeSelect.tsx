import type { ComponentPropsWithRef } from 'react'
import { ChevronDown } from 'lucide-react'

/**
 * Native selects, one look per dress. PROVISIONAL (kit capture 05): each look is the class
 * string a call site wore before capture, kept as-is (missing dark: partners included).
 */
export type NativeSelectLook =
  | 'chartZoom'
  | 'lodgeInput'
  | 'requestType'
  | 'requestTypeSm'
  | 'forecastWeek'
  | 'compareYear'
  | 'processSession'
  | 'configInput'
  | 'syncControl'
  | 'auditPerson'
  | 'lodgingField'
  | 'lodgingFieldSnug'
  | 'lodgingFieldSnugDim'
  | 'partySize'
  | 'assignField'

const LOOKS: Record<NativeSelectLook, { readonly select: string; readonly chevron?: string }> = {
  chartZoom: {
    select: 'border-border bg-card text-foreground rounded border px-2 py-1 text-xs',
  },
  lodgeInput: {
    select: 'input-lodge',
  },
  requestType: {
    select: 'border-border bg-background rounded-lg border px-3 py-2',
  },
  requestTypeSm: {
    select: 'border-border bg-background rounded-lg border px-3 py-2 text-sm',
  },
  forecastWeek: {
    select:
      'border-border bg-background text-foreground focus:ring-primary rounded-lg border px-2 py-1 text-sm focus:ring-1 focus:outline-none',
  },
  compareYear: {
    select:
      'border-border bg-background text-foreground focus:ring-primary rounded-lg border px-3 py-1.5 text-sm focus:ring-2 focus:outline-none',
  },
  processSession: {
    select:
      'border-border bg-background text-foreground focus:ring-primary/30 focus:border-primary cursor-pointer appearance-none rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
    chevron:
      'text-muted-foreground pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2',
  },
  configInput: {
    select:
      'border-border bg-background text-foreground focus:border-forest-500 focus:ring-forest-500 rounded-lg border px-3 py-1.5 text-sm focus:ring-1 focus:outline-none',
  },
  syncControl: {
    select:
      'bg-background focus:ring-primary/20 cursor-pointer rounded-lg border-none px-3 py-2 text-sm font-medium focus:ring-2 focus:outline-none',
  },
  auditPerson: {
    select:
      'bg-background border-border rounded-lg border px-3 py-2 text-sm font-medium focus:outline-none',
  },
  lodgingField: {
    select:
      'border-border bg-background focus:ring-primary/50 rounded-md border px-2 py-1.5 text-sm focus:ring-2 focus:outline-none',
  },
  lodgingFieldSnug: {
    select:
      'border-border bg-background focus:ring-primary/50 rounded-md border px-2 py-1.5 text-sm focus:ring-2 focus:outline-none py-1',
  },
  lodgingFieldSnugDim: {
    select:
      'border-border bg-background focus:ring-primary/50 rounded-md border px-2 py-1.5 text-sm focus:ring-2 focus:outline-none py-1 disabled:opacity-50',
  },
  partySize: {
    select:
      'border-border bg-background text-foreground focus:border-primary/50 focus:ring-primary/10 rounded-md border px-1.5 py-1 text-sm focus:ring-2 focus:outline-none',
  },
  assignField: {
    select:
      'border-border bg-background text-foreground focus:border-primary/50 focus:ring-primary/10 rounded-md border px-1.5 py-1 text-sm font-normal focus:ring-2 focus:outline-none',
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
