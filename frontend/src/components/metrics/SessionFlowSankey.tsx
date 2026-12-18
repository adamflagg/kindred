/**
 * SessionFlowSankey - Sankey flow diagram showing session-to-session transitions.
 *
 * Visualizes how campers flow from base year sessions to compare year sessions
 * (or "Did Not Return"). Nodes with the same CampMinder session ID share a color
 * across source and target sides. Links are colored by source session.
 */

import { formatCount } from '../../utils/numberFormat'
import { useState, useMemo } from 'react'
import { Sankey, Tooltip, ResponsiveContainer } from 'recharts'
import type { SankeyData } from '../../utils/retentionTransforms'

import { buildCmIdColorMap, resolveNodeColor, DID_NOT_RETURN_COLOR } from './sankeyColors'
import { ChartTooltipCard } from '../../kit/charts/ChartTooltipCard'

function stripSuffix(name: string): string {
  return name.replace(/ \(from\)$/, '').replace(/ \(to\)$/, '')
}

interface CustomTooltipProps {
  active?: boolean
  payload?: Array<{
    payload?: {
      source?: number
      target?: number
      value?: number
      payload?: { source?: number; target?: number; value?: number }
    }
  }>
  sankeyData: SankeyData
}

function SankeyTooltip({ active, payload, sankeyData }: CustomTooltipProps) {
  if (!active || !payload?.[0]) return null

  const data = payload[0].payload?.payload ?? payload[0].payload
  if (data?.source == null || data.target == null) return null

  const sourceName = stripSuffix(sankeyData.nodes[data.source]?.name ?? '')
  const targetName = stripSuffix(sankeyData.nodes[data.target]?.name ?? '')
  const value = data.value ?? 0

  return (
    <ChartTooltipCard variant="popover">
      <span className="font-medium">{sourceName}</span>
      <span className="text-muted-foreground mx-1">&rarr;</span>
      <span className="font-medium">{targetName}</span>
      <span className="text-muted-foreground ml-2">
        {formatCount(value)} camper{value !== 1 ? 's' : ''}
      </span>
    </ChartTooltipCard>
  )
}

/**
 * Props passed by Recharts to custom link renderer.
 *
 * Note: Recharts passes source/target as full enriched node objects, not
 * numeric indices (despite what Recharts' own types suggest).
 */
interface SankeyLinkProps {
  sourceX: number
  sourceY: number
  sourceControlX: number
  targetX: number
  targetY: number
  targetControlX: number
  linkWidth: number
  index: number
  payload: {
    source: { cmId?: number | null; name?: string }
    target: { cmId?: number | null; name?: string }
    value: number
  }
}

interface SessionFlowSankeyProps {
  data: SankeyData
  title: string
}

export function SessionFlowSankey({ data, title }: SessionFlowSankeyProps) {
  const [hoveredLinkIndex, setHoveredLinkIndex] = useState<number | null>(null)

  const sourceCount = new Set(data.links.map((l) => l.source)).size
  const height = Math.max(500, sourceCount * 100)

  // Build a unified color map: cm_id -> color, applied to both sides
  const cmIdColorMap = useMemo(() => buildCmIdColorMap(data.nodes), [data])

  // Node index -> color (for the node renderer which still receives indices)
  const nodeIndexColorMap = useMemo(() => {
    const map = new Map<number, string>()
    data.nodes.forEach((node, idx) => {
      map.set(idx, resolveNodeColor(node, cmIdColorMap))
    })
    return map
  }, [data, cmIdColorMap])

  return (
    <div className="card-lodge p-4">
      <h3 className="text-foreground mb-4 text-base font-semibold">{title}</h3>
      <ResponsiveContainer width="100%" height={height}>
        <Sankey
          data={data}
          nodeWidth={14}
          nodePadding={24}
          sort={false}
          margin={{ top: 10, right: 160, bottom: 10, left: 160 }}
          link={
            // Recharts Sankey passes link geometry props that don't match its own types
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ((props: any) => {
              const {
                sourceX,
                sourceY,
                sourceControlX,
                targetX,
                targetY,
                targetControlX,
                linkWidth,
                index,
                payload,
              } = props as SankeyLinkProps

              // payload.source/target are node objects (not indices)
              const sourceColor = resolveNodeColor(payload.source, cmIdColorMap)
              const targetColor = resolveNodeColor(payload.target, cmIdColorMap)
              const isFallbackLink =
                sourceColor === DID_NOT_RETURN_COLOR || targetColor === DID_NOT_RETURN_COLOR
              const gradientId = `sankey-gradient-${index}`

              let opacity = 0.45
              if (hoveredLinkIndex !== null) {
                opacity = index === hoveredLinkIndex ? 0.7 : 0.1
              }

              return (
                <g>
                  {!isFallbackLink && (
                    <defs>
                      <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor={sourceColor} />
                        <stop offset="100%" stopColor={targetColor} />
                      </linearGradient>
                    </defs>
                  )}
                  <path
                    d={`M${sourceX},${sourceY} C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`}
                    fill="none"
                    stroke={isFallbackLink ? DID_NOT_RETURN_COLOR : `url(#${gradientId})`}
                    strokeWidth={linkWidth}
                    strokeOpacity={opacity}
                    style={{ transition: 'stroke-opacity 0.15s ease' }}
                    onMouseEnter={() => setHoveredLinkIndex(index)}
                    onMouseLeave={() => setHoveredLinkIndex(null)}
                  />
                </g>
              )
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            }) as any
          }
          node={({
            x,
            y,
            width,
            height: h,
            index,
          }: {
            x: number
            y: number
            width: number
            height: number
            index: number
          }) => {
            const name = data.nodes[index]?.name ?? ''
            const displayName = stripSuffix(name)
            const isSource = index < sourceCount
            const color = nodeIndexColorMap.get(index) ?? DID_NOT_RETURN_COLOR

            return (
              <g>
                <rect x={x} y={y} width={width} height={h} fill={color} rx={2} />
                <text
                  x={isSource ? x - 6 : x + width + 6}
                  y={y + h / 2}
                  textAnchor={isSource ? 'end' : 'start'}
                  dominantBaseline="central"
                  className="fill-foreground text-xs"
                >
                  {displayName}
                </text>
              </g>
            )
          }}
        >
          <Tooltip content={<SankeyTooltip sankeyData={data} />} />
        </Sankey>
      </ResponsiveContainer>
    </div>
  )
}
