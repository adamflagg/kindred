/**
 * An earlier season's figure, on Analytics › Today and Forecast. From one session alone it is plain text. When
 * embedded sessions folded into it (#15), or that season's session ran in parts, it is the kit's dotted-underline
 * trigger (HELP_HEADER), and hover, focus or a click-to-pin opens kit/Tooltip's bubble with the breakdown on one line
 * (#50, wording A, the round-5 mock): "2026: Session 2 268 · Starter Camp 2 58 · 3 66" (a folded name drops its
 * "Session "). The parts come with CampMinder's names, and a camp session prints the one staff gave it. The note on sessions added in shows only when one folded in.
 */
import { Fragment, type ReactNode } from 'react'
import { HELP_HEADER } from '../../kit/kitStyles'
import { Tooltip } from '../../kit/Tooltip'
import type { ApiTodayPriorPart } from '../../types/api-types'
import { formatCount } from '../../utils/numberFormat'
import { detailSessionName } from '../../utils/sessionName'
import { foldedLine } from './foldedLine'

export function FoldedFigure({
  parts,
  year,
  priorYear,
  children,
}: {
  parts: readonly ApiTodayPriorPart[] | null | undefined
  /** The season on screen, which the added sessions have no match in. */
  year: number
  /** The season the figure counts. */
  priorYear: number
  children: ReactNode
}) {
  if (!parts) return <>{children}</>
  const named = parts.map((p) => ({ ...p, name: detailSessionName(p.name, priorYear) }))
  return (
    <Tooltip
      className={`${HELP_HEADER} rounded-sm p-0 font-normal tabular-nums`}
      content={
        <>
          <div>
            <span className="text-foreground font-semibold">{String(priorYear)}:</span>{' '}
            {foldedLine(named).map(([name, n], i) => (
              <Fragment key={`${name}-${String(i)}`}>
                {i > 0 && ' · '}
                {name} <span className="font-semibold tabular-nums">{formatCount(n)}</span>
              </Fragment>
            ))}
          </div>
          {parts.some((p) => p.folded) && (
            <div className="text-muted-foreground mt-1">
              Sessions with no {String(year)} match are added to the session that contains them.
            </div>
          )}
        </>
      }
    >
      {children}
    </Tooltip>
  )
}
