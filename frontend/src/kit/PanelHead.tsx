import { X, type LucideIcon } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'

import { InitialTile } from './Avatar'
import { KIT_BTN2, KIT_GLYPH_BTN_ON_GREEN } from './tokens'

/**
 * Drawer and modal heads: the forest strip at the top of a slide-in or embedded record panel
 * (`PanelHeadFrame`), the household year-members modal (`ModalHead`) and the unit editor
 * (`UnitHead`). PROVISIONAL (kit capture 10): captured as-is from `CamperDetailsPanel`,
 * `HouseholdYearMembersModal` and `LodgingUnitsPanel`. The differences between the variants are
 * kept as they are; the avatar, name row, close button and module words come in as children or
 * props.
 *
 * A slide-in panel about a person or a family is built from `PanelHeadSubject`, `PanelFactStrip`
 * and `PanelFoot`, inside a `SlideOverPanel`.
 */

export type PanelHeadVariant = 'embedded' | 'slide-in'

export function PanelHeadFrame({
  variant,
  children,
}: {
  readonly variant: PanelHeadVariant
  readonly children: ReactNode
}) {
  if (variant === 'embedded') {
    return (
      <div className="from-forest-700 via-forest-800 to-forest-900 flex-shrink-0 bg-gradient-to-br p-4 text-white">
        {children}
      </div>
    )
  }
  return (
    <div className="from-forest-700 via-forest-800 to-forest-900 flex-shrink-0 bg-gradient-to-br text-white">
      <div className="p-5">{children}</div>
    </div>
  )
}

/** A family or a write-in has no gender to colour its tile by. */
const PLAIN_TILE = 'bg-forest-400 dark:bg-forest-500'

/** A head's facts with a dot between each two; a blank one is left out, and its dot with it. */
export function PanelFacts({ facts }: { readonly facts: readonly string[] }) {
  return facts
    .filter((fact) => fact.trim() !== '')
    .map((fact, index) => (
      <Fragment key={index}>
        {index > 0 && <span>•</span>}
        <span>{fact}</span>
      </Fragment>
    ))
}

/** Who a slide-in panel is about: the letter tile, the name, a line of facts and the X. */
export function PanelHeadSubject({
  letter,
  tileToneClass = PLAIN_TILE,
  name,
  badge,
  facts,
  onClose,
  children,
}: {
  readonly letter: string
  readonly tileToneClass?: string
  readonly name: ReactNode
  /** After the name. */
  readonly badge?: ReactNode
  /** Printed with dots between; a blank one is left out (`PanelFacts`). */
  readonly facts: readonly string[]
  readonly onClose: () => void
  /** Lines under the facts. */
  readonly children?: ReactNode
}) {
  return (
    <PanelHeadFrame variant="slide-in">
      <div className="flex items-start gap-4">
        <InitialTile size="panelHero" toneClass={tileToneClass}>
          {letter}
        </InitialTile>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold tracking-tight">{name}</h2>
              {badge}
            </div>
            <button
              onClick={onClose}
              aria-label="Close panel"
              className={`${KIT_GLYPH_BTN_ON_GREEN} -mr-1`}
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="text-forest-100 mt-1 flex items-center gap-2 text-sm">
            <PanelFacts facts={facts} />
          </div>
          {children}
        </div>
      </div>
    </PanelHeadFrame>
  )
}

/** The dark strip of quick facts under a slide-in or embedded panel's head; it scrolls away with the sections. */
export function PanelFactStrip({
  testId,
  children,
}: {
  readonly testId?: string
  /** `PanelFact`s. */
  readonly children: ReactNode
}) {
  return (
    <div data-testid={testId} className="bg-forest-900 border-forest-600/20 border-b px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">{children}</div>
    </div>
  )
}

export function PanelFact({
  icon: Icon,
  amber = false,
  hidden = false,
  children,
}: {
  readonly icon: LucideIcon
  /** Something for staff to notice: no cabin, a first-timer. */
  readonly amber?: boolean
  /** Keeps its place and shows nothing. */
  readonly hidden?: boolean
  readonly children: ReactNode
}) {
  return (
    <div
      className={`flex items-center gap-1.5 ${amber ? 'text-amber-300' : 'text-forest-100'} ${
        hidden ? 'invisible' : ''
      }`}
    >
      <Icon className={amber ? 'h-3 w-3' : 'text-forest-300 h-3 w-3'} />
      <span>{children}</span>
    </div>
  )
}

/** The bar at the foot of a slide-in panel: whatever the panel offers, then Close. */
export function PanelFoot({
  onClose,
  children,
}: {
  readonly onClose: () => void
  readonly children?: ReactNode
}) {
  return (
    <div className="border-border bg-card space-y-2 border-t p-4">
      {children}
      <button onClick={onClose} className={`${KIT_BTN2} w-full`}>
        Close
      </button>
    </div>
  )
}

export function ModalHead({
  titleId,
  title,
  subtitle,
}: {
  readonly titleId: string
  readonly title: ReactNode
  readonly subtitle: ReactNode
}) {
  return (
    <div className="from-forest-700 via-forest-800 to-forest-900 bg-gradient-to-br p-4 pr-12 text-white">
      <h2 id={titleId} className="truncate text-lg font-bold">
        {title}
      </h2>
      <p className="text-forest-100 mt-0.5 text-xs">{subtitle}</p>
    </div>
  )
}

export function UnitHead({
  icon: Icon,
  titleId,
  title,
  subtitle,
}: {
  readonly icon: LucideIcon
  readonly titleId: string
  readonly title: ReactNode
  readonly subtitle: ReactNode
}) {
  return (
    <div className="from-forest-700 to-forest-800 bg-gradient-to-r px-6 py-5 pr-14">
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-white/10 p-2">
          <Icon className="h-6 w-6 text-amber-400" />
        </div>
        <div>
          <h2 id={titleId} className="font-display text-xl font-bold text-white">
            {title}
          </h2>
          <p className="text-forest-200 text-sm">{subtitle}</p>
        </div>
      </div>
    </div>
  )
}
