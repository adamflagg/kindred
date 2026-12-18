import React from 'react'

import { TrackBar } from '../kit/charts/Bars'
import type { TrackTone } from '../kit/charts/chartLook'

interface BunkUtilizationBarProps {
  utilization: number
  occupancy: number
  capacity: number
}

export const BunkUtilizationBar = React.memo(function BunkUtilizationBar({
  utilization,
  occupancy,
  capacity,
}: BunkUtilizationBarProps) {
  const tone: TrackTone =
    occupancy > capacity
      ? 'red'
      : utilization >= 90
        ? 'orange'
        : utilization >= 70
          ? 'yellow'
          : 'green'

  return (
    <div className="mb-3">
      <TrackBar variant="utilization" pct={Math.min(100, utilization)} tone={tone} />
    </div>
  )
})
