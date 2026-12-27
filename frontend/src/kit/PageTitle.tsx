import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Trees } from 'lucide-react'

import { Card } from './CardSurface'

/**
 * Page titles: the plain heading that opens a page (no forest band). PROVISIONAL (kit capture 10):
 * captured as-is from the debug pages (`debug`), the Analytics header (`metrics`), Registration's
 * Geographic (`geo`; its controls share the title's line since look review 4) and My Account
 * (`account`). The four differ by accident (font, size, icon placement) and are kept as they are. Module words come in as props.
 */

export type PageTitleProps =
  | {
      readonly variant: 'debug'
      readonly icon: LucideIcon
      readonly title: ReactNode
      readonly subtitle: ReactNode
      /** Drawn after the `flex-1` body (a trailing button). */
      readonly action?: ReactNode
      /** Adds `relative` to the root (pages that sit over TitleTrees). */
      readonly raised?: boolean
      /** `data-tour` on the root. */
      readonly tour?: string
    }
  | {
      readonly variant: 'metrics'
      readonly title: ReactNode
      readonly subtitle: ReactNode
      readonly subtitleTestId?: string
    }
  | {
      readonly variant: 'geo'
      readonly icon: LucideIcon
      readonly title: ReactNode
      /** The page's own controls, at the right end of the title's line. */
      readonly action?: ReactNode
    }
  | {
      readonly variant: 'account'
      readonly icon: LucideIcon
      readonly title: ReactNode
      readonly subtitle: ReactNode
    }

export function PageTitle(props: PageTitleProps) {
  if (props.variant === 'debug') {
    const { icon: Icon, title, subtitle, action, raised, tour } = props
    return (
      <div
        className={raised ? 'relative flex items-center gap-4' : 'flex items-center gap-4'}
        data-tour={tour}
      >
        <div className="shadow-lodge flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-amber-500 ring-4 shadow-amber-500/25 ring-amber-100 dark:ring-amber-900/30">
          <Icon className="text-forest-900 h-7 w-7" />
        </div>
        <div className="flex-1">
          <h1 className="font-display text-foreground text-2xl font-bold">{title}</h1>
          <p className="text-muted-foreground mt-1 text-sm">{subtitle}</p>
        </div>
        {action}
      </div>
    )
  }
  if (props.variant === 'metrics') {
    return (
      <div className="mb-4 print:hidden">
        <h1 className="text-foreground text-xl font-bold">{props.title}</h1>
        <p className="text-muted-foreground mt-0.5 text-sm" data-testid={props.subtitleTestId}>
          {props.subtitle}
        </p>
      </div>
    )
  }
  if (props.variant === 'geo') {
    const { icon: Icon, title, action } = props
    return (
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <h1 className="text-foreground flex items-center gap-2 text-2xl font-bold">
          <Icon className="text-primary h-6 w-6" />
          {title}
        </h1>
        {action && <div className="ml-auto">{action}</div>}
      </div>
    )
  }
  const { icon: Icon, title, subtitle } = props
  return (
    <Card pad="4-6" className="mb-6">
      <h1 className="font-display flex items-center gap-3 text-2xl font-bold sm:text-3xl">
        <Icon className="text-primary h-6 w-6 sm:h-7 sm:w-7" />
        {title}
      </h1>
      <p className="text-muted-foreground mt-2">{subtitle}</p>
    </Card>
  )
}

/** Decorative trees behind a debug title; the page root must be `relative`. */
export function TitleTrees() {
  return (
    <div className="text-forest-200/30 dark:text-forest-800/20 pointer-events-none absolute -top-4 right-8">
      <Trees className="h-24 w-24" strokeWidth={1} />
    </div>
  )
}
