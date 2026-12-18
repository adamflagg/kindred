import type { CSSProperties } from 'react'
import { Chip } from '../../../kit/Chip'
import { PHASE_COLORS } from './phaseColors'

export function PhaseBadge({ phase, label }: { phase: string; label: string }) {
  const color = PHASE_COLORS[phase]
  if (!color) return null

  const shortLabel = label.replace(/ Registration$/, '')
  const style: CSSProperties = {
    backgroundColor: color.replace('hsl(', 'hsla(').replace(')', ', 0.15)'),
    color,
  }

  return (
    <Chip shape="r-1x0.5-xs-m" className="ml-1.5" style={style}>
      {shortLabel}
    </Chip>
  )
}
