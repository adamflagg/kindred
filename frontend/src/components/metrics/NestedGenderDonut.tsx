/**
 * NestedGenderDonut - the Waitlist and Cancellations gender donuts (#2898).
 *
 * Inner ring: every gender identity label, in the fixed order (#76 a), in the kit's colour tokens.
 * Outer ring: each label split into the tab's parts, in the label's colour at the part's opacity. The kit's
 * colours are hex and var(), so the old shading by parsing an HSL string is gone.
 *
 * PM-5 = A (owner, 2026-12-08): no words on the rings, and a side table in place of the legend, one row per
 * label with its total and its count in each part, so the thin labels read as clearly as the big two.
 */

import type { ReactNode } from 'react'
import { PieChart, Pie, Cell, Tooltip } from 'recharts'
import type { GenderBreakdown, DrilldownFilter } from '../../types/metrics'
import { ChartCard } from './ChartCard'
import { ChartSideTable } from './ChartSideTable'
import { SliceTooltip, SLICE_TOOLTIP_WRAPPER } from './SliceTooltip'
import { genderDisplayName } from '../../kit/genderIdentity'
import { nestedGenderRings, type DonutPart, type OuterSlice, type Slice } from './nestedGenderRings'
import { CHART_CARD } from '../../kit/charts/chartLook'

export type { DonutPart } from './nestedGenderRings'

/** The PM-5 mock's two-ring donut: 190px, inner ring 40 to 62, outer ring 66 to 88. */
const DONUT = { size: 190, inner: [40, 62], outer: [66, 88] } as const

interface NestedGenderDonutProps {
  data: GenderBreakdown[]
  parts: readonly DonutPart[]
  remainder?: DonutPart
  /** What the outer ring splits by, for the line under the chart ("status before cancelling"). */
  outerRing: string
  title?: string
  /** The drill-down a slice opens (statuses, waitlist context); gender value and label are filled in. */
  drilldown?: Omit<DrilldownFilter, 'type' | 'value' | 'label'>
  onSegmentClick?: (filter: DrilldownFilter) => void
  /** Under the legend: the Gender field count line. */
  footer?: ReactNode
}

export function NestedGenderDonut({
  data,
  parts,
  remainder,
  title = 'Gender Distribution',
  outerRing,
  drilldown,
  onSegmentClick,
  footer,
}: NestedGenderDonutProps) {
  const { inner, outer } = nestedGenderRings(data, parts, remainder)
  const total = data.reduce((sum, g) => sum + g.count, 0)

  const open = (item: Slice | undefined) => {
    if (!onSegmentClick || !item) return
    onSegmentClick({
      ...drilldown,
      type: 'gender',
      value: item.gender,
      label: genderDisplayName(item.gender),
    })
  }

  const shownParts = [...parts, ...(remainder ? [remainder] : [])].filter((p) =>
    outer.some((o) => o.part === p.label)
  )
  const partCount = (gender: string, part: string) =>
    outer.filter((o) => o.gender === gender && o.part === part).reduce((sum, o) => sum + o.value, 0)

  return (
    <ChartCard title={title} isEmpty={data.length === 0} footer={footer} centerContent>
      <div className="flex w-full flex-col">
        <div className="flex flex-wrap items-center justify-center gap-3.5">
          <PieChart width={DONUT.size} height={DONUT.size} className="flex-none">
            <Pie<Slice>
              data={inner}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={DONUT.inner[0]}
              outerRadius={DONUT.inner[1]}
              stroke={CHART_CARD}
              onClick={(_, i) => open(inner[i])}
              style={{ cursor: onSegmentClick ? 'pointer' : undefined }}
            >
              {inner.map((d, i) => (
                <Cell key={`inner-${i}`} fill={d.color} />
              ))}
            </Pie>
            <Pie<OuterSlice>
              data={outer}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={DONUT.outer[0]}
              outerRadius={DONUT.outer[1]}
              stroke={CHART_CARD}
              onClick={(_, i) => open(outer[i])}
              style={{ cursor: onSegmentClick ? 'pointer' : undefined }}
            >
              {outer.map((d, i) => (
                <Cell key={`outer-${i}`} fill={d.color} fillOpacity={d.opacity} />
              ))}
            </Pie>
            <Tooltip
              content={<SliceTooltip total={total} />}
              wrapperStyle={SLICE_TOOLTIP_WRAPPER}
            />
          </PieChart>
          <ChartSideTable
            labelHeader="Gender"
            valueHeader="Total"
            parts={shownParts.map((p) => ({
              label: p.short ?? p.label,
              color: p.color,
              opacity: p.opacity,
            }))}
            rows={inner.map((d) => ({
              label: d.name,
              color: d.color,
              value: d.value,
              parts: shownParts.map((p) => partCount(d.gender, p.label)),
              onOpen: onSegmentClick ? () => open(d) : undefined,
            }))}
          />
        </div>
        <p className="text-muted-foreground mt-1.5 text-center text-[11.5px]">
          Inner ring: gender. Outer ring: {outerRing}, shaded by the gender&apos;s own colour, as
          the table shows.
        </p>
      </div>
    </ChartCard>
  )
}
