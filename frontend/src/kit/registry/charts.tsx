import type { KitEntry } from './types'
import type { KitFamily } from './families'
import { CHART_HUE } from '../charts/chartLook'

export const entries: KitEntry[] = [
  {
    id: 'chart.palette',
    family: 'chart',
    export: 'CHART_HUE',
    status: 'provisional',
    origin: [
      'frontend/src/components/metrics/BreakdownChart.tsx',
      'frontend/src/components/metrics/TrendLineChart.tsx',
      'frontend/src/components/metrics/sankeyColors.ts',
      'frontend/src/utils/yearColors.ts',
      'frontend/src/utils/chartFormatters.ts',
      'frontend/src/pages/metrics/trends/phaseColors.ts',
      'frontend/src/pages/metrics/trends/VelocityPage.tsx',
    ],
    nearest: [],
    note: 'every series hue and palette the charts draw with, named by hue',
    specimen: () => (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {Object.entries(CHART_HUE).map(([name, colour]) => (
          <span key={name} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ display: 'inline-block', width: 12, height: 12, background: colour }} />
            <code>{name}</code>
          </span>
        ))}
      </div>
    ),
  },
]
export const captured: readonly KitFamily[] = []
