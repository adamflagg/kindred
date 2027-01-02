/**
 * SessionBunkHeatmap - 2D grid showing retention rates by session (rows) × bunk (columns).
 *
 * Split into sub-tables by gender area: Boys (B-*), Girls (G-*), All-Gender (AG-*).
 * Sessions sorted by date when sessionDateLookup provided, else by name.
 * Cells show retention percentages, color-coded:
 * Green (>=60%), amber (40-60%), red (<40%).
 * Missing session-bunk combos show "—" with neutral background.
 * Hovering any data cell shows retention stats; cells with staff also show counselors.
 */

import { useMemo, useState, useCallback } from 'react'
import type { RetentionBySessionBunk } from '../../types/metrics'
import type { SessionDateLookup } from '../../utils/sessionUtils'
import type { BunkStaffInfo } from '../../hooks/useBunkStaff'
import { BunkCellTooltip } from './BunkStaffTooltip'
import { formatRate } from '../../utils/numberFormat'
import { getRetentionCellColor as getCellColor } from '../../utils/retentionColors'
import { bunkGrid } from './bunkGrid'
import { HEAT_TONE } from '../../kit/charts/chartLook'
import { KeyRow, KeySwatch } from '../../kit/Legend'
import { TABLE_LOOK, heatInCard } from '../../kit/tableLooks'
import { Card } from '../../kit/CardSurface'

const LOOK = heatInCard(TABLE_LOOK.figures)
/** A cabin's name stays on one line; the box scrolls sideways when they don't all fit. */
const CABIN = LOOK.thMid.replace('whitespace-normal', 'whitespace-nowrap')
/** The sessions stay at the left while the cabins scroll, with the line beside them their own, so it stays too. */
const PIN = 'sticky left-0 z-10 border-r [&+*]:border-l-0'

interface BunkHeatmapTableProps {
  title: string
  sessions: readonly string[]
  bunks: readonly string[]
  at: (session: string, bunk: string) => RetentionBySessionBunk | undefined
  bunkStaff: Map<string, BunkStaffInfo[]> | undefined
  /** Nothing over it: the card's own edge is its line. */
  first: boolean
}

function BunkHeatmapTable({ title, sessions, bunks, at, bunkStaff, first }: BunkHeatmapTableProps) {
  const [hoveredCell, setHoveredCell] = useState<{ session: string; bunk: string } | null>(null)
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 })

  const staffMap = bunkStaff instanceof Map ? bunkStaff : undefined

  const handleMouseEnter = useCallback((session: string, bunk: string, e: React.MouseEvent) => {
    setHoveredCell({ session, bunk })
    setTooltipPos({ x: e.clientX + 10, y: e.clientY + 10 })
  }, [])

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!hoveredCell) return
      setTooltipPos({ x: e.clientX + 10, y: e.clientY + 10 })
    },
    [hoveredCell]
  )

  const handleMouseLeave = useCallback(() => {
    setHoveredCell(null)
  }, [])

  const hoveredItem = hoveredCell ? at(hoveredCell.session, hoveredCell.bunk) : null
  const hoveredStaff =
    hoveredCell && staffMap ? staffMap.get(`${hoveredCell.session}|${hoveredCell.bunk}`) : undefined

  return (
    <div data-section className={first ? undefined : 'border-border border-t'}>
      <div className={LOOK.titleBar}>
        <h4 className="text-foreground text-base font-semibold">{title}</h4>
      </div>
      <div className="overflow-x-auto">
        <table className={LOOK.tableHeat}>
          <thead>
            <tr>
              <th
                className={`${LOOK.th.replace('whitespace-normal', 'whitespace-nowrap')} ${PIN}`}
              />
              {bunks.map((bunk) => (
                <th key={bunk} className={CABIN}>
                  {bunk}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={LOOK.bodyEnd}>
            {sessions.map((session) => (
              <tr key={session} className={LOOK.rowMid}>
                <th scope="row" className={`${LOOK.rowHead} ${PIN}`}>
                  {session}
                </th>
                {bunks.map((bunk) => {
                  const item = at(session, bunk)
                  const hasStaff = staffMap?.has(`${session}|${bunk}`)
                  if (!item) {
                    return (
                      // No explicit role: <td> already has an implicit
                      // "cell" role in a plain (non-grid) table — restating
                      // it as role="cell" is what trips
                      // no-interactive-element-to-noninteractive-role, since
                      // aria-query's <td> schema is ambiguous between
                      // "cell" and "gridcell". getByRole('cell') still
                      // matches via the implicit role.
                      <td key={bunk} className={`${LOOK.tdMid} text-muted-foreground min-w-10`}>
                        —
                      </td>
                    )
                  }
                  const cellClass = [
                    `${LOOK.tdTint} min-w-10 font-medium`,
                    getCellColor(item.retention_rate),
                    hasStaff ? 'cursor-help' : 'cursor-default',
                  ].join(' ')
                  return (
                    // See the empty-cell branch above: role="cell" is
                    // redundant on a <td> and trips the interactive-role
                    // check via aria-query's ambiguous gridcell/cell schema.
                    <td
                      key={bunk}
                      className={cellClass}
                      onMouseEnter={(e) => handleMouseEnter(session, bunk, e)}
                      onMouseMove={handleMouseMove}
                      onMouseLeave={handleMouseLeave}
                    >
                      {formatRate(item.retention_rate)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hoveredCell && hoveredItem && (
        <BunkCellTooltip
          bunkName={hoveredCell.bunk}
          retention={{
            returnedCount: hoveredItem.returned_count,
            baseCount: hoveredItem.base_count,
            rate: hoveredItem.retention_rate,
          }}
          staff={hoveredStaff}
          isVisible={true}
          position={tooltipPos}
        />
      )}
    </div>
  )
}

interface SessionBunkHeatmapProps {
  data: RetentionBySessionBunk[]
  sessionDateLookup?: SessionDateLookup
  bunkStaff?: Map<string, BunkStaffInfo[]> | undefined
}

export function SessionBunkHeatmap({
  data,
  sessionDateLookup = {},
  bunkStaff,
}: SessionBunkHeatmapProps) {
  const tables = useMemo(() => bunkGrid(data, sessionDateLookup), [data, sessionDateLookup])
  if (tables.length === 0) return null

  return (
    <Card className="overflow-clip">
      {tables.map(({ key, ...table }, i) => (
        <BunkHeatmapTable key={key} {...table} bunkStaff={bunkStaff} first={i === 0} />
      ))}

      {/* Legend */}
      <KeyRow
        variant="heat"
        lead="Retention:"
        tour="retention-bunks-legend"
        items={[
          {
            key: 'low',
            swatch: <KeySwatch shape="heat" tone={HEAT_TONE.low} />,
            label: 'Low (<40%)',
          },
          {
            key: 'mid',
            swatch: <KeySwatch shape="heat" tone={HEAT_TONE.mid} />,
            label: 'Mid (40-60%)',
          },
          {
            key: 'high',
            swatch: <KeySwatch shape="heat" tone={HEAT_TONE.high} />,
            label: 'High (≥60%)',
          },
        ]}
      />
    </Card>
  )
}
