import type { KitEntry } from './types'
import type { KitFamily } from './families'
import { TableSortHeader } from '../TableSortHeader'

export const entries: KitEntry[] = [
  {
    id: 'table.sort-header',
    family: 'table',
    export: 'TableSortHeader',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/MetricSortHeader.tsx'],
    nearest: ['table.sortable-column-header'],
    note: 'Analytics sortable header with a faint two-way arrow',
    specimen: () => (
      <table>
        <thead>
          <tr>
            <TableSortHeader label="Nights" direction={null} onSort={() => {}} />
          </tr>
        </thead>
      </table>
    ),
  },
]
export const captured: readonly KitFamily[] = []
