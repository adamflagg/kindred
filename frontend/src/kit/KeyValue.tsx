import type { ReactNode } from 'react'

/**
 * Key/value rows. PROVISIONAL (kit capture 13): captured as-is from the pipeline debug panels
 * (debug, group), the parsed-requests panel (stacked), the map unit popover (split, list) and the
 * raw data panel (block). Colours and values come in as props; no module is imported.
 */

export type KeyValueVariant = 'debug' | 'stacked' | 'split'

export function KeyValueRow({
  variant,
  label,
  children,
  mono = false,
  valueClass,
  warning = false,
}: {
  readonly variant: KeyValueVariant
  readonly label: ReactNode
  readonly children: ReactNode
  /** 'debug', 'stacked'. */
  readonly mono?: boolean
  /** 'stacked': the colour (default 'text-foreground'). 'split': the dd class, passed through exactly. */
  readonly valueClass?: string | undefined
  /** 'stacked' only. */
  readonly warning?: boolean
}) {
  if (variant === 'debug') {
    return (
      <div className="flex items-baseline gap-3 py-1">
        <span className="text-muted-foreground shrink-0 text-xs font-medium">{label}</span>
        <span className={`text-foreground text-sm ${mono ? 'font-mono text-xs' : ''}`}>
          {children}
        </span>
      </div>
    )
  }
  if (variant === 'stacked') {
    return (
      <div>
        <span className="text-muted-foreground block">{label}</span>
        <span
          className={`${mono ? 'font-mono' : 'font-medium'} ${valueClass ?? 'text-foreground'} ${warning ? 'text-amber-600 italic dark:text-amber-400' : ''}`}
        >
          {children}
        </span>
      </div>
    )
  }
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={valueClass}>{children}</dd>
    </div>
  )
}

export function KeyValueList({ children }: { readonly children: ReactNode }) {
  return <dl className="flex flex-col gap-0.5 text-xs">{children}</dl>
}

export function KeyValueGroup({
  label,
  children,
}: {
  readonly label: string
  readonly children: ReactNode
}) {
  return (
    <div className="space-y-2">
      <p className="text-muted-foreground text-[10px] font-semibold tracking-widest uppercase">
        {label}
      </p>
      <div className="space-y-1">{children}</div>
    </div>
  )
}

/** Renders a dt and dd with no dl around them, as the raw data panel does today. */
export function KeyValueBlock({
  label,
  meta,
  children,
}: {
  readonly label: string
  readonly meta: ReactNode
  readonly children: ReactNode
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <dt className="text-muted-foreground text-sm font-medium">{label}</dt>
        <div className="text-muted-foreground flex items-center gap-3 text-xs">{meta}</div>
      </div>
      <dd className="bg-muted/50 mt-1 rounded-lg p-3 text-sm whitespace-pre-wrap">{children}</dd>
    </div>
  )
}
