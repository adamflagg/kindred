// Capture proof for family `chip` (03c, commit A): admin Sheets tab status chips.
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { SheetsTab } from '../../components/admin/SheetsTab'
import type { SheetsWorkbook } from '../../hooks/useSheetsWorkbooks'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

const wb = (
  id: string,
  status: SheetsWorkbook['status'],
  over: Partial<SheetsWorkbook> = {}
): SheetsWorkbook => ({
  id,
  spreadsheet_id: `sheet_${id}`,
  workbook_type: 'year',
  year: 2026,
  title: `Workbook ${id}`,
  url: `https://sheets.example.test/${id}`,
  tab_count: 4,
  total_records: 1200,
  status,
  error_message: status === 'error' ? 'Quota exceeded' : '',
  created: '2026-01-01 00:00:00.000Z',
  last_sync: '2026-03-01 12:00:00.000Z',
  ...over,
})

vi.mock('../../hooks/useSheetsWorkbooks', () => ({
  useSheetsWorkbooks: () => ({
    data: [
      wb('w1', 'ok', { workbook_type: 'globals', year: 0 }),
      wb('w2', 'syncing', { year: 2026 }),
      wb('w3', 'error', { year: 2025 }),
    ],
    isLoading: false,
    error: null,
  }),
  useMultiWorkbookExport: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

// The rendered times are local-time strings: pin the zone so the fixture is machine-independent.
process.env['TZ'] = 'UTC'

describe('chip capture 03c: admin Sheets tab', () => {
  it('components/admin/SheetsTab.tsx:55 ok, syncing, error', () => {
    const { container } = render(<SheetsTab />)
    expectFixture('chip', 'sheets-tab-status-badges', normalisedHtml(container))
  })
})
