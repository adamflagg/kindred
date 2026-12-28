// Commit A for plan 05, admin and shared chrome: select and picker looks pinned on the unmigrated code.
// Setups follow ProcessRequestOptions.test, AuditLogTab.test, YearSelector.test and the geo dialog tests.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createElement } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { SelectInput } from '../../components/admin/ConfigInputs'
import { MergeDialog } from '../../components/admin/geo/MergeDialog'
import { ResolveDialog } from '../../components/admin/geo/ResolveDialog'
import ProcessRequestOptions from '../../components/admin/ProcessRequestOptions'
import { AuditLogTab } from '../../components/admin/audit/AuditLogTab'
import YearSelector from '../../components/YearSelector'
import { CurrentYearContext } from '../../hooks/useCurrentYear'
import { around, capture, must } from './pickerHelpers'

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn().mockReturnValue({
      getFullList: vi.fn().mockResolvedValue([
        {
          id: 'pb1',
          cm_id: 1000001,
          name: 'Starter Camp 1',
          session_type: 'main',
          year: 2025,
          start_date: '2025-06-01',
        },
        {
          id: 'pb3',
          cm_id: 1000004,
          name: 'Session 2a',
          session_type: 'embedded',
          year: 2025,
          start_date: '2025-06-15',
        },
      ]),
    }),
  },
}))
vi.mock('../../hooks/useAuditLog', () => ({
  useAuditLog: () => ({
    isLoading: false,
    error: null,
    data: { items: [], page: 1, per_page: 10, total: 0 },
  }),
  useAuditLogActors: () => ({
    data: { actors: [{ email: 'alex.rivera@example.com', name: 'Alex Rivera' }] },
  }),
}))
vi.mock('../../hooks/useGeoData', () => {
  const canonicals = {
    data: {
      results: [
        {
          canonical_name: 'Oak Valley Middle',
          city: 'Oakland',
          state: 'CA',
          country: '',
          source: 'nces',
          has_coords: true,
          camper_count: 10,
        },
        {
          canonical_name: 'Riverside Elementary',
          city: 'San Francisco',
          state: 'CA',
          country: '',
          source: 'nces',
          has_coords: true,
          camper_count: 5,
        },
        {
          canonical_name: 'Hillcrest Academy',
          city: 'Los Angeles',
          state: 'CA',
          country: '',
          source: 'pss',
          has_coords: true,
          camper_count: 3,
        },
      ],
    },
    isLoading: false,
  }
  const mutation = { mutateAsync: vi.fn().mockResolvedValue({}), isPending: false }
  return {
    useAllCanonicals: () => canonicals,
    useCreateOverride: () => mutation,
    useApproveSuggested: () => mutation,
    useMergeCanonical: () => mutation,
  }
})
vi.mock('../../hooks/useCurrentYear', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useCurrentYear')>()),
  useYear: () => 2025,
}))

function withClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

describe('plan 05 capture: admin selects', () => {
  it('captures process-request-session', async () => {
    withClient(
      <ProcessRequestOptions isOpen onClose={vi.fn()} onSubmit={vi.fn()} isProcessing={false} />
    )
    await capture(
      'process-request-session',
      around(
        must(document.querySelector('label[for="session-select"]'), 'label'),
        must(document.querySelector('#session-select'), '#session-select')
      )
    )
  })

  it('captures config-select-input', async () => {
    const view = render(
      <SelectInput
        value=""
        onChange={vi.fn()}
        config={{
          placeholder: 'Select...',
          options: [
            { value: 'a', label: 'Option A' },
            { value: 'b', label: 'Option B' },
          ],
        }}
      />
    )
    await capture('config-select-input', view.container.firstElementChild)
  })

  it('captures audit-person', async () => {
    render(
      <MemoryRouter initialEntries={['/manage/audit']}>
        <AuditLogTab />
      </MemoryRouter>
    )
    await capture('audit-person', screen.getByLabelText('Person').parentElement)
  })
})

describe('plan 05 capture: YearSelector', () => {
  function selector(aid: boolean) {
    return render(
      createElement(
        CurrentYearContext.Provider,
        {
          value: {
            currentYear: 2026,
            setCurrentYear: vi.fn(),
            availableYears: [2026, 2025, 2024, 2023],
            configuredYear: 2026,
            isTransitioning: false,
            isYearReady: true,
          },
        },
        createElement(YearSelector, aid ? { aid: true } : {})
      )
    )
  }

  it('captures year-selector', async () => {
    await capture('year-selector', selector(false).container.firstElementChild)
  })

  it('captures year-selector-open', async () => {
    const view = selector(false)
    await userEvent.click(screen.getByRole('button'))
    await capture('year-selector-open', view.container.firstElementChild)
  })

  it('captures year-selector-aid', async () => {
    await capture('year-selector-aid', selector(true).container.firstElementChild)
  })

  it('captures year-selector-aid-open', async () => {
    const view = selector(true)
    await userEvent.click(screen.getByRole('button'))
    await capture('year-selector-aid-open', view.container.firstElementChild)
  })
})

describe('plan 05 capture: geo result lists', () => {
  it('captures resolve-dialog-results', async () => {
    render(
      <ResolveDialog
        open
        onClose={vi.fn()}
        gapName="Hillcrest High"
        gapType="non_canonical_grouped"
        category="school"
        year={2025}
      />
    )
    await userEvent.click(screen.getByText('Oak Valley Middle'))
    await capture('resolve-dialog-results', document.querySelector('div.max-h-48.overflow-y-auto'))
  })

  it('captures merge-dialog-results', async () => {
    render(
      <MergeDialog
        open
        onClose={vi.fn()}
        sourceCanonical="Riverside Elementary"
        category="school"
        year={2025}
      />
    )
    fireEvent.click(screen.getByText('Oak Valley Middle'))
    await capture('merge-dialog-results', document.querySelector('div.max-h-48.overflow-y-auto'))
  })
})
