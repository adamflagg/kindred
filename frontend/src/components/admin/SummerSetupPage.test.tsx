/** Summer › Setup: the two tabs that were Manage › Configuration (#3511). The tab comes from the address. */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useSolverConfig } from '../../hooks/useSolverConfig'
import { SummerSetupPage } from './SummerSetupPage'

// Mock useSolverConfig to avoid API calls
vi.mock('../../hooks/useSolverConfig', () => ({
  useSolverConfig: vi.fn(() => ({
    data: {
      sections: [
        {
          id: 'test-section',
          name: 'Test Section',
          description: 'Test',
          configs: [
            {
              id: 'cfg_test_key',
              config_key: 'test_key',
              value: '10',
              description: 'A test config',
              metadata: {
                friendly_name: 'Test Setting',
                business_category: 'solver',
                component_type: 'number',
              },
            },
          ],
        },
        {
          id: 'processing-section',
          name: 'Processing Section',
          description: 'Processing',
          configs: [
            {
              id: 'cfg_proc_key',
              config_key: 'proc_key',
              value: '5',
              description: 'A processing config',
              metadata: {
                friendly_name: 'Processing Setting',
                business_category: 'processing',
                component_type: 'number',
              },
            },
          ],
        },
      ],
    },
    isLoading: false,
    error: null,
  })),
}))

vi.mock('../../hooks/useSolverConfigMutation', () => ({
  useUpdateSolverConfig: vi.fn(() => ({
    mutateAsync: vi.fn(),
    isPending: false,
  })),
  useResetSolverConfig: vi.fn(() => ({
    mutateAsync: vi.fn(),
    isPending: false,
  })),
}))

function open(tab: string, search = '') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/summer/setup/${tab}${search}`]}>
        <Routes>
          <Route path="/summer/setup/:tab" element={<SummerSetupPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

const tabs = () => within(screen.getByRole('navigation', { name: 'Summer setup sections' }))
const lit = () =>
  tabs()
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent)

describe('SummerSetupPage', () => {
  afterEach(() => {
    vi.mocked(useSolverConfig).mockClear()
  })

  it('is headed Summer Setup', () => {
    open('optimizer')
    expect(screen.getByRole('heading', { name: 'Summer Setup' })).toBeInTheDocument()
  })

  it('has two tabs, once each, and neither of the empty categories', () => {
    open('optimizer')
    expect(
      tabs()
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')])
    ).toEqual([
      ['Bunk Optimizer', '/summer/setup/optimizer'],
      ['Request Processing', '/summer/setup/requests'],
    ])
    expect(screen.queryByText('Data & History')).toBeNull()
    expect(screen.queryByText('General')).toBeNull()
  })

  it('keeps the settings on screen under one line when a later refresh fails', () => {
    const loaded = useSolverConfig()
    const refetch = vi.fn()
    vi.mocked(useSolverConfig).mockReturnValue({
      ...loaded,
      error: new Error('offline'),
      refetch,
    } as unknown as ReturnType<typeof useSolverConfig>)
    try {
      open('optimizer')
      expect(screen.getByPlaceholderText('Search settings...')).toBeInTheDocument()
      expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
      expect(screen.queryByText('Failed to load configuration')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(refetch).toHaveBeenCalledTimes(1)
    } finally {
      vi.mocked(useSolverConfig).mockReturnValue(loaded)
    }
  })

  it('keeps the season on its tabs', () => {
    open('optimizer', '?year=2025')
    expect(tabs().getByRole('link', { name: 'Request Processing' })).toHaveAttribute(
      'href',
      '/summer/setup/requests?year=2025'
    )
  })

  it('shows the optimizer settings on Bunk Optimizer', () => {
    open('optimizer')
    expect(lit()).toEqual(['Bunk Optimizer'])
    expect(screen.getByText('Test Setting')).toBeInTheDocument()
    expect(screen.queryByText('Processing Setting')).toBeNull()
  })

  it('shows the processing settings on Request Processing', () => {
    open('requests')
    expect(lit()).toEqual(['Request Processing'])
    expect(screen.getByText('Processing Setting')).toBeInTheDocument()
    expect(screen.queryByText('Test Setting')).toBeNull()
  })

  it('offers the Scales panel only where settings carry a word', () => {
    const view = open('optimizer')
    expect(screen.getByLabelText('Toggle scale guide')).toBeInTheDocument()
    view.unmount()
    open('requests')
    expect(screen.queryByLabelText('Toggle scale guide')).toBeNull()
  })

  it('opens Bunk Optimizer for an address that names no tab of its own', () => {
    open('no-such-tab')
    expect(lit()).toEqual(['Bunk Optimizer'])
    expect(screen.getByText('Test Setting')).toBeInTheDocument()
  })

  it('keeps an unsaved change when you look at the other tab', () => {
    open('optimizer')
    fireEvent.change(screen.getByDisplayValue('10'), { target: { value: '11' } })
    fireEvent.click(tabs().getByRole('link', { name: 'Request Processing' }))
    expect(screen.getByRole('button', { name: 'Save 1' })).toBeInTheDocument()
    fireEvent.click(tabs().getByRole('link', { name: 'Bunk Optimizer' }))
    expect(screen.getByDisplayValue('11')).toBeInTheDocument()
  })

  it('keeps its heading and tabs while the settings load, and offers no reset yet', () => {
    vi.mocked(useSolverConfig).mockReturnValueOnce({
      data: undefined,
      isLoading: true,
      error: null,
    } as unknown as ReturnType<typeof useSolverConfig>)
    open('optimizer')
    expect(screen.getByRole('heading', { name: 'Summer Setup' })).toBeInTheDocument()
    expect(tabs().getAllByRole('link')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Reset to Defaults' })).toBeNull()
  })

  it('keeps Reset to Defaults at the end of the tab row', () => {
    open('requests')
    expect(tabs().getByRole('button', { name: 'Reset to Defaults' })).toBeInTheDocument()
  })
})
