import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

/**
 * Drawer and modal heads: the forest strip at the top of a slide-in or embedded record panel
 * (`PanelHeadFrame`), the household year-members modal (`ModalHead`) and the unit editor
 * (`UnitHead`). PROVISIONAL (kit capture 10): captured as-is from `CamperDetailsPanel`,
 * `HouseholdYearMembersModal` and `LodgingUnitsPanel`. The differences between the variants are
 * kept as they are; the avatar, name row, close button and module words come in as children or
 * props.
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
