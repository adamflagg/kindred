// Capture proof for family `button` (12b, commit A): the filled faces of the admin process dialog,
// Sheets tab and canonical reference list, drawn from the UNMIGRATED code. Harnesses follow
// forms.adminprocess, chips.adminsheets and chips.admingeo.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import ProcessRequestOptions from '../../components/admin/ProcessRequestOptions'
import { SheetsTab } from '../../components/admin/SheetsTab'
import { CanonicalReferenceList } from '../../components/admin/geo/CanonicalReferenceList'
import type { SheetsWorkbook } from '../../hooks/useSheetsWorkbooks'
import type { CanonicalEntry } from '../../services/geoService'
import { expectFixture } from './fixture'
import { snip } from './snip'

const state = vi.hoisted(() => ({ workbooks: [] as unknown[] }))

const wb = (id: string): SheetsWorkbook => ({
  id,
  spreadsheet_id: `sheet_${id}`,
  workbook_type: 'year',
  year: 2026,
  title: `Workbook ${id}`,
  url: `https://sheets.example.test/${id}`,
  tab_count: 4,
  total_records: 1200,
  status: 'ok',
  error_message: '',
  created: '2026-01-01 00:00:00.000Z',
  last_sync: '2026-03-01 12:00:00.000Z',
})

const entries: CanonicalEntry[] = [
  {
    canonical_name: 'Riverside Suggested School',
    city: 'Oakland',
    state: 'CA',
    country: '',
    source: 'suggested',
    has_coords: true,
    camper_count: 20,
  },
]

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn().mockReturnValue({
      getFullList: vi.fn().mockResolvedValue([
        {
          id: 'pb1',
          cm_id: 1000001,
          name: 'Session 1',
          session_type: 'main',
          year: 2025,
          start_date: '2025-06-01',
        },
      ]),
    }),
  },
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../hooks/useSheetsWorkbooks', () => ({
  useSheetsWorkbooks: () => ({ data: state.workbooks, isLoading: false, error: null }),
  useMultiWorkbookExport: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('../../hooks/useGeoData', () => {
  const mutation = { mutateAsync: vi.fn().mockResolvedValue({}), isPending: false }
  return {
    useAllCanonicals: () => ({ data: { results: entries }, isLoading: false, isError: false }),
    useCanonicalSources: () => ({
      data: {
        canonical_name: 'Riverside Suggested School',
        city: 'Oakland',
        state: 'CA',
        country: '',
        sources: [
          {
            original_value: 'Riverside Sugg Schl',
            count: 2,
            confidence: 0.85,
            state_distribution: {},
          },
        ],
      },
      isLoading: false,
    }),
    useCreateOverride: () => mutation,
    useMergeCanonical: () => mutation,
  }
})

process.env['TZ'] = 'UTC'

describe('button capture 12b: admin faces', () => {
  it('ProcessRequestOptions.tsx:307 process (tealBlock)', () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ProcessRequestOptions isOpen onClose={vi.fn()} onSubmit={vi.fn()} isProcessing={false} />
      </QueryClientProvider>
    )
    expectFixture('button', 'process-request-options-307', snip([screen.getByText('Process')]))
  })

  it('SheetsTab.tsx:174 export all with workbooks and :197 export when empty (solidXsIcon / solidXs)', () => {
    state.workbooks = [wb('w1')]
    const full = render(<SheetsTab />)
    const header = snip(
      Array.from(document.body.querySelectorAll('button')).filter((b) =>
        b.className.includes('bg-forest-700')
      )
    )
    full.unmount()
    state.workbooks = []
    render(<SheetsTab />)
    const empty = snip(
      Array.from(document.body.querySelectorAll('button')).filter((b) =>
        b.className.includes('bg-forest-700')
      )
    )
    expectFixture('button', 'sheets-tab-174', header)
    expectFixture('button', 'sheets-tab-197', empty)
  })

  it('CanonicalReferenceList.tsx:383 approve suggested (forestXsIcon)', async () => {
    render(
      <CanonicalReferenceList
        category="school"
        year={2026}
        onReassignSource={vi.fn()}
        onApprove={vi.fn()}
      />
    )
    const user = userEvent.setup()
    await user.click(screen.getByTestId('canonical-name'))
    expectFixture(
      'button',
      'canonical-reference-list-383',
      snip([screen.getByRole('button', { name: /approve/i })])
    )
  })
})
