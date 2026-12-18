import type { ReactNode } from 'react'

/**
 * Two independent scroll columns with a rule between. PROVISIONAL (kit capture 13): captured
 * as-is from admin/geo/GeoManagementPage.tsx.
 */
export function SplitPane({
  left,
  right,
  leftTestId,
  rightTestId,
}: {
  readonly left: ReactNode
  readonly right: ReactNode
  readonly leftTestId?: string
  readonly rightTestId?: string
}) {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-2">
      <div
        data-testid={leftTestId}
        className="border-border space-y-4 overflow-y-auto border-r p-3"
      >
        {left}
      </div>
      <div data-testid={rightTestId} className="overflow-y-auto p-3">
        {right}
      </div>
    </div>
  )
}
