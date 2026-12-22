/**
 * Hook for managing chart zoom/brush state.
 *
 * Each chart should get its own instance to avoid cross-chart
 * zoom contamination (#510). Exposes isZoomedIn to avoid showing
 * a Reset button when the brush covers the full range (#511).
 *
 * A zoom is a pair of row positions, so it means nothing once the rows change: pass a `resetKey`
 * naming what the chart draws (its season and weeks) and the zoom clears when that changes.
 */

import { useCallback, useMemo, useState } from 'react'

export function useChartZoom(dataLength: number, resetKey = '') {
  const [zoomRange, setZoomRange] = useState<[number, number] | null>(null)
  const [zoomedKey, setZoomedKey] = useState(resetKey)
  // During render, so no frame draws the new rows with the old zoom
  if (zoomedKey !== resetKey) {
    setZoomedKey(resetKey)
    setZoomRange(null)
  }

  const handleBrushChange = useCallback((range: { startIndex?: number; endIndex?: number }) => {
    if (range.startIndex !== undefined && range.endIndex !== undefined) {
      const s = range.startIndex
      const e = range.endIndex
      setZoomRange((prev) => (prev?.[0] === s && prev[1] === e ? prev : [s, e]))
    }
  }, [])

  const resetZoom = useCallback(() => setZoomRange(null), [])

  const isZoomedIn = useMemo(
    () => zoomRange !== null && (zoomRange[0] > 0 || zoomRange[1] < dataLength - 1),
    [zoomRange, dataLength]
  )

  return { zoomRange, setZoomRange, handleBrushChange, resetZoom, isZoomedIn }
}
