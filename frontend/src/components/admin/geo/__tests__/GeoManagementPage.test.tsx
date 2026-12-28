import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router'
import { GeoManagementPage } from '../GeoManagementPage'
import { useGeoGaps, useGeoPagePrefetch } from '../../../../hooks/useGeoData'

// Mock hooks
const mockApproveMutate = vi.fn()
const mockRejectMutate = vi.fn()
const mockFillMutate = vi.fn()
const gapsRead = vi.hoisted(() => ({
  data: {
    matched: 7,
    canonical_no_coords: [
      { name: 'Nowhere City', count: 2, percentage: 5, source_count: 1, state_distribution: {} },
    ],
    non_canonical_grouped: [
      { name: 'Test', count: 5, percentage: 10, source_count: 1, state_distribution: {} },
    ],
    non_canonical_ungrouped: [
      { name: 'Other', count: 3, percentage: 6, source_count: 1, state_distribution: {} },
    ],
    total_gaps: 3,
  },
  isLoading: false,
  isError: false,
}))
vi.mock('../../../../hooks/useGeoData', () => ({
  useGeoGaps: vi.fn(() => gapsRead),
  useAllCanonicals: vi.fn(() => ({
    data: {
      results: [
        {
          canonical_name: 'Riverside Elementary',
          city: 'Riverside',
          state: 'CA',
          country: 'US',
          source: 'confirmed',
          camper_count: 10,
        },
        {
          canonical_name: 'Oak Valley Middle',
          city: 'Oak Valley',
          state: 'CA',
          country: 'US',
          source: 'suggested',
          camper_count: 5,
        },
      ],
    },
    isLoading: false,
  })),
  useGeoOverrides: vi.fn(() => ({ data: [], isLoading: false })),
  useCreateOverride: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useCanonicalSearch: vi.fn(() => ({ data: null, isLoading: false })),
  useCanonicalSources: vi.fn(() => ({ data: null, isLoading: false })),
  useBatchResolveCoords: vi.fn(() => ({ mutate: mockFillMutate, isPending: false })),
  useMergeCanonical: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useApproveSuggested: vi.fn(() => ({ mutate: mockApproveMutate, isPending: false })),
  useRejectSuggested: vi.fn(() => ({ mutate: mockRejectMutate, isPending: false })),
  useGeoPagePrefetch: vi.fn(),
}))
const mockSavedNames = vi.fn((_category: string, _year: number) => ({ data: [] as unknown[] }))
vi.mock('../../../../hooks/useGeoSavedNames', () => ({
  useSavedNames: (category: string, year: number) => mockSavedNames(category, year),
}))
vi.mock('../../../../hooks/useCurrentYear', () => ({
  useYear: vi.fn(() => 2025),
}))

function renderPage(initialPath = '/manage/geo/cities') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialPath]}>
        <GeoManagementPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('GeoManagementPage', () => {
  // Opened from a link that names a season: its three tabs, and the step from /manage/geo to Cities, stay in it.
  it.each(['/manage/geo?year=2025', '/manage/geo/schools?year=2025'])(
    'keeps the season of the address: %s',
    (address) => {
      const At = () => {
        const { pathname, search } = useLocation()
        return <output>{pathname + search}</output>
      }
      render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={[address]}>
            <GeoManagementPage />
            <At />
          </MemoryRouter>
        </QueryClientProvider>
      )
      expect(screen.getByRole('status')).toHaveTextContent(address.replace(/geo\?/, 'geo/cities?'))
      const tabs = within(screen.getByTestId('category-tabs')).getAllByRole('link')
      expect(tabs.map((tab) => tab.getAttribute('href'))).toEqual([
        '/manage/geo/cities?year=2025',
        '/manage/geo/schools?year=2025',
        '/manage/geo/congregations?year=2025',
      ])
    }
  )

  it('renders horizontal tab bar with three category tabs', () => {
    renderPage()
    const tabBar = screen.getByTestId('category-tabs')
    expect(within(tabBar).getByText('Cities')).toBeInTheDocument()
    expect(within(tabBar).getByText('Schools')).toBeInTheDocument()
    expect(within(tabBar).getByText('Congregations')).toBeInTheDocument()
  })

  it('renders split-screen with left and right panels', () => {
    renderPage()
    expect(screen.getByTestId('left-panel')).toBeInTheDocument()
    expect(screen.getByTestId('right-panel')).toBeInTheDocument()
  })

  it('says how far the names are over the two lists, each count once', () => {
    renderPage()
    expect(screen.getAllByTestId('count-bar-key').map((key) => key.textContent)).toEqual([
      '7 matched',
      '1 spelled several ways',
      '1 spelled one way',
    ])
    expect(screen.getByRole('button', { name: '1 not on the map yet' })).toBeInTheDocument()
    expect(screen.queryByText(/remaining/)).not.toBeInTheDocument()
  })

  it('lists the names that need work open, with nothing to unfold', () => {
    renderPage()
    expect(screen.getAllByTestId('gap-name').map((name) => name.textContent)).toEqual([
      'Test',
      'Other',
      'Nowhere City',
    ])
  })

  it('goes to the names that are not on the map when their count is pressed', async () => {
    const into = vi.fn()
    Element.prototype.scrollIntoView = into
    renderPage()
    await userEvent.setup().click(screen.getByRole('button', { name: '1 not on the map yet' }))
    expect(into.mock.contexts).toEqual([screen.getByTestId('not-on-the-map')])
  })

  it('fills in every known name, and passes on which ones the list shows while it leaves some out', async () => {
    renderPage()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Fill them all in' }))
    expect(mockFillMutate).toHaveBeenLastCalledWith(['Nowhere City'])
    await user.click(screen.getByLabelText(/active enrollees/i))
    await user.click(screen.getByRole('button', { name: 'Fill them all in' }))
    expect(mockFillMutate).toHaveBeenLastCalledWith(undefined)
  })

  it('keeps the bar and the lists when a later refresh fails, and says so', () => {
    vi.mocked(useGeoGaps).mockReturnValueOnce({
      ...gapsRead,
      isError: true,
    } as unknown as ReturnType<typeof useGeoGaps>)
    renderPage()
    expect(screen.getAllByTestId('count-bar-key')).toHaveLength(3)
    expect(screen.getAllByTestId('gap-name')).toHaveLength(3)
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
    expect(screen.queryByText('Failed to load gap data')).not.toBeInTheDocument()
  })

  it('renders active enrollees toggle', () => {
    renderPage()
    expect(screen.getByLabelText(/active enrollees/i)).toBeInTheDocument()
  })

  // The server counts each camper once whether the box is ticked or not (owner, 2026-12-26).
  it('counts campers with the box ticked and without', async () => {
    renderPage()
    expect(screen.getByText('5 campers')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByLabelText(/active enrollees/i))
    expect(useGeoGaps).toHaveBeenLastCalledWith('city', 2025, false)
    expect(screen.getByText('5 campers')).toBeInTheDocument()
  })

  it('calls useGeoPagePrefetch with current category, year, and activeOnly', () => {
    renderPage()
    expect(useGeoPagePrefetch).toHaveBeenCalledWith('city', 2025, true)
  })

  it('switches category on tab click', async () => {
    renderPage()
    const user = userEvent.setup()
    const tabBar = screen.getByTestId('category-tabs')
    await user.click(within(tabBar).getByText('Schools'))
    // Verify the Schools tab is active
    expect(within(tabBar).getByText('Schools').closest('[data-active]')).toHaveAttribute(
      'data-active',
      'true'
    )
  })

  it('renders merge buttons on canonical entries', () => {
    renderPage()
    const mergeButtons = screen.getAllByRole('button', { name: /merge canonical/i })
    expect(mergeButtons.length).toBeGreaterThan(0)
  })

  it('does not render MergeDialog by default', () => {
    renderPage()
    // MergeDialog title includes "Merge:" -- it should not be visible when dialog is closed
    expect(screen.queryByText(/Merge:/)).not.toBeInTheDocument()
  })

  it('lists the saved name changes of the tab that is open, folded until asked for', async () => {
    mockSavedNames.mockImplementation((category) => ({
      data: [
        {
          id: category,
          kind: 'merge',
          name: `${category} name`,
          becomes: 'Other',
          year: 2025,
          saved_at: '2025-03-01T18:30:00Z',
        },
      ],
    }))
    renderPage()
    const user = userEvent.setup()
    expect(mockSavedNames).toHaveBeenLastCalledWith('city', 2025)
    expect(screen.queryByTestId('saved-name')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /saved name changes/i }))
    expect(screen.getByTestId('saved-name')).toHaveTextContent('city name')

    await user.click(within(screen.getByTestId('category-tabs')).getByText('Schools'))
    expect(screen.queryByTestId('saved-name')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /saved name changes/i }))
    expect(screen.getByTestId('saved-name')).toHaveTextContent('school name')
  })
})
