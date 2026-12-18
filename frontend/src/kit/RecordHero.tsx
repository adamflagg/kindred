import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router'

/**
 * Record heads: the dark hero that opens a camper record (`RecordHero` with its line and fact
 * parts) and the light card head for a person with no enrolment (`RecordCardHead`). PROVISIONAL
 * (kit capture 10): captured as-is from `camper/HeroHeader` and `CamperDetail`. Module words,
 * the avatar, the status badge and the action button come in as nodes.
 */

export interface RecordBack {
  readonly to: string
  readonly label: ReactNode
}

export function RecordHero({
  back,
  avatar,
  title,
  titleAside,
  children,
  action,
  facts,
}: {
  readonly back: RecordBack
  readonly avatar: ReactNode
  readonly title: ReactNode
  readonly titleAside?: ReactNode
  /** Lines under the name row (RecordHeroLine, the retired-mark row). */
  readonly children?: ReactNode
  readonly action: ReactNode
  readonly facts: ReactNode
}) {
  return (
    <div className="from-forest-700 via-forest-800 to-forest-900 shadow-lodge-lg overflow-hidden rounded-2xl bg-gradient-to-br">
      <div className="px-6 pt-5">
        <Link
          to={back.to}
          className="text-forest-200 inline-flex items-center gap-1.5 text-sm font-medium transition-colors hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          {back.label}
        </Link>
      </div>
      <div className="px-6 pt-4 pb-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          {avatar}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl lg:text-4xl">
                {title}
              </h1>
              {titleAside}
            </div>
            {children}
          </div>
          <div className="flex-shrink-0">{action}</div>
        </div>
      </div>
      <div className="bg-forest-900/50 border-forest-600/30 border-t px-6 py-4 backdrop-blur-sm">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">{facts}</div>
      </div>
    </div>
  )
}

export function RecordHeroLine({
  variant,
  children,
}: {
  readonly variant: 'alias' | 'info'
  readonly children: ReactNode
}) {
  return (
    <p
      className={
        variant === 'alias'
          ? 'text-forest-200 mt-0.5 text-lg'
          : 'text-forest-100 mt-2 text-base sm:text-lg'
      }
    >
      {children}
    </p>
  )
}

export function RecordHeroFact({
  icon: Icon,
  to,
  children,
}: {
  readonly icon?: LucideIcon
  readonly to?: string
  readonly children: ReactNode
}) {
  return (
    <div className="text-forest-100 flex items-center gap-2">
      {Icon ? <Icon className="text-forest-300 h-4 w-4" /> : null}
      {to ? (
        <Link to={to} className="text-sm transition-colors hover:text-white">
          {children}
        </Link>
      ) : (
        <span className="text-sm">{children}</span>
      )}
    </div>
  )
}

export function RecordCardHead({
  back,
  title,
  subtitle,
  children,
}: {
  readonly back: RecordBack
  readonly title: ReactNode
  readonly subtitle: ReactNode
  readonly children?: ReactNode
}) {
  return (
    <div className="dark:bg-card border-border rounded-2xl border bg-white p-6 shadow-sm">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Link
            to={back.to}
            className="text-muted-foreground hover:text-primary mb-2 inline-block text-sm font-medium"
          >
            {back.label}
          </Link>
          <h1 className="text-foreground text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
          <p className="text-muted-foreground mt-2 text-lg">{subtitle}</p>
          {children}
        </div>
      </div>
    </div>
  )
}
