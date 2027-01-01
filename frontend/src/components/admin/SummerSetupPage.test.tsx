/** Summer › Setup: what is left of Manage › Configuration (#3511). The tab comes from the address. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useSolverConfig } from '../../hooks/useSolverConfig'
import { useResetSolverConfig, useUpdateSolverConfig } from '../../hooks/useSolverConfigMutation'
import { ConfirmWindow } from '../../kit/ConfirmWindow'
import toast from '../../kit/toast'
import { listRowOf } from '../../test/listRow'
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
              category: 'objective',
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
          // Season rows live in the same table. They carry no metadata, so they fall under Other Settings.
          id: 'other',
          title: 'Other Settings',
          configs: [
            {
              id: 'cfg_limited',
              category: 'session_availability',
              subcategory: '2026',
              config_key: 'limited_threshold',
              value: 80,
              metadata: null,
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
        <ConfirmWindow />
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

  it('has the search at the left of its row, where the open Scales guide does not cover it', () => {
    open('optimizer')
    const box = screen.getByPlaceholderText('Search settings...').parentElement!
    const row = listRowOf(box)
    // a direct child, so not in the group the row pushes to its right end
    expect([...row.children]).toEqual([box])
  })

  it('has one tab: Request Processing is gone', () => {
    open('optimizer')
    expect(
      tabs()
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')])
    ).toEqual([['Bunk Optimizer', '/summer/setup/optimizer']])
    expect(screen.queryByText(/request processing/i)).toBeNull()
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

  it.each([
    ['resets every setting once Reset to Defaults is answered', 'Reset to Defaults', 1],
    ['resets nothing on Cancel', 'Cancel', 0],
  ])('%s', async (_name, answer, resets) => {
    const mutateAsync = vi.fn().mockResolvedValue(undefined)
    const reset = useResetSolverConfig()
    vi.mocked(useResetSolverConfig).mockReturnValue({ ...reset, mutateAsync } as never)
    try {
      open('optimizer')
      fireEvent.click(screen.getByRole('button', { name: 'Reset to Defaults' }))
      const asked = screen.getByRole('dialog', { name: 'Reset ALL settings to factory defaults?' })
      expect(asked).toHaveTextContent('This cannot be undone and will affect optimizer behavior.')
      expect(mutateAsync).not.toHaveBeenCalled()

      fireEvent.click(within(asked).getByRole('button', { name: answer }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(mutateAsync).toHaveBeenCalledTimes(resets)
    } finally {
      vi.mocked(useResetSolverConfig).mockReturnValue(reset)
    }
  })

  it('keeps the season on its tabs', () => {
    open('optimizer', '?year=2025')
    expect(tabs().getByRole('link', { name: 'Bunk Optimizer' })).toHaveAttribute(
      'href',
      '/summer/setup/optimizer?year=2025'
    )
  })

  it("shows the solver's settings, and none of a season's own", () => {
    open('optimizer')
    expect(lit()).toEqual(['Bunk Optimizer'])
    expect(screen.getByText('Test Setting')).toBeInTheDocument()
    expect(screen.queryByText('limited_threshold')).toBeNull()
    expect(screen.queryByText('Other Settings')).toBeNull()
  })

  it('finds no season row in a search either', () => {
    open('optimizer')
    fireEvent.change(screen.getByPlaceholderText('Search settings...'), {
      target: { value: 'limited' },
    })
    expect(screen.getByText('No settings found')).toBeInTheDocument()
  })

  it('offers the Scales panel', () => {
    open('optimizer')
    expect(screen.getByLabelText('Toggle scale guide')).toBeInTheDocument()
  })

  it.each(['requests', 'no-such-tab'])('opens Bunk Optimizer for /summer/setup/%s', (tab) => {
    open(tab)
    expect(lit()).toEqual(['Bunk Optimizer'])
    expect(screen.getByText('Test Setting')).toBeInTheDocument()
  })

  it('keeps its heading and tabs while the settings load, and offers no reset yet', () => {
    vi.mocked(useSolverConfig).mockReturnValueOnce({
      data: undefined,
      isLoading: true,
      error: null,
    } as unknown as ReturnType<typeof useSolverConfig>)
    open('optimizer')
    expect(screen.getByRole('heading', { name: 'Summer Setup' })).toBeInTheDocument()
    expect(tabs().getAllByRole('link')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Reset to Defaults' })).toBeNull()
  })

  it('keeps Reset to Defaults at the end of the tab row', () => {
    open('optimizer')
    expect(tabs().getByRole('button', { name: 'Reset to Defaults' })).toBeInTheDocument()
  })

  describe('a number outside its range', () => {
    const number = (config_key: string, friendly_name: string, value: number) => ({
      id: config_key,
      category: 'objective',
      subcategory: '',
      config_key,
      value,
      metadata: {
        friendly_name,
        component_type: 'number',
        data_type: 'float',
        min_value: 1,
        max_value: 10,
      },
    })
    const openTwo = () => {
      const mutateAsync = vi.fn().mockResolvedValue(undefined)
      const loaded = vi.mocked(useSolverConfig)()
      const update = vi.mocked(useUpdateSolverConfig)()
      vi.mocked(useSolverConfig).mockReturnValue({
        ...loaded,
        data: {
          sections: [
            {
              id: 's',
              title: 'Section',
              configs: [number('first', 'First Setting', 2), number('second', 'Second Setting', 3)],
            },
          ],
        },
      } as unknown as ReturnType<typeof useSolverConfig>)
      vi.mocked(useUpdateSolverConfig).mockReturnValue({ ...update, mutateAsync })
      const said = vi.spyOn(toast, 'error').mockReturnValue('')
      restore = () => {
        vi.mocked(useSolverConfig).mockReturnValue(loaded)
        vi.mocked(useUpdateSolverConfig).mockReturnValue(update)
        said.mockRestore()
      }
      open('optimizer')
      return { mutateAsync, said }
    }
    let restore = () => {}
    afterEach(() => {
      restore()
    })
    const type = (from: string, to: string) => {
      fireEvent.change(screen.getByDisplayValue(from), { target: { value: to } })
    }
    const save = () => {
      fireEvent.click(screen.getByRole('button', { name: /^Save/ }))
    }

    it('saves nothing, a good number beside it included, and names the setting', async () => {
      const { mutateAsync, said } = openTwo()
      type('2', '5')
      type('3', '50')
      save()
      await waitFor(() => {
        expect(said).toHaveBeenCalledWith(
          'Nothing saved. Second Setting: Must be a number from 1 to 10'
        )
      })
      expect(mutateAsync).not.toHaveBeenCalled()
    })

    it('names a setting the search has hidden', async () => {
      const { mutateAsync, said } = openTwo()
      type('3', '50')
      fireEvent.change(screen.getByPlaceholderText('Search settings...'), {
        target: { value: 'first' },
      })
      save()
      await waitFor(() => {
        expect(said).toHaveBeenCalledWith(
          'Nothing saved. Second Setting: Must be a number from 1 to 10'
        )
      })
      expect(mutateAsync).not.toHaveBeenCalled()
    })

    it('saves once the number is inside', async () => {
      const { mutateAsync, said } = openTwo()
      type('3', '50')
      type('50', '10')
      save()
      await waitFor(() => {
        expect(mutateAsync.mock.calls).toEqual([[{ key: 'objective.second', value: '10' }]])
      })
      expect(said).not.toHaveBeenCalled()
    })

    it('leaves only what is not stored after a save that fails halfway, and names it', async () => {
      const { mutateAsync, said } = openTwo()
      mutateAsync.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Not allowed.'))
      type('2', '5')
      type('3', '7')
      save()
      await waitFor(() => {
        expect(said).toHaveBeenCalledWith('Second Setting not saved: Not allowed. Saved 1 change.')
      })
      expect(screen.getByRole('button', { name: /^Save/ })).toHaveTextContent('Save 1')
      save()
      await waitFor(() => {
        expect(mutateAsync.mock.calls.map(([sent]) => sent as unknown)).toEqual([
          { key: 'objective.first', value: '5' },
          { key: 'objective.second', value: '7' },
          { key: 'objective.second', value: '7' },
        ])
      })
    })

    it('says nothing was saved before the first one that fails', async () => {
      const { mutateAsync, said } = openTwo()
      mutateAsync.mockRejectedValueOnce(new Error('Not allowed.'))
      type('2', '5')
      type('3', '7')
      save()
      await waitFor(() => {
        expect(said).toHaveBeenCalledWith('Nothing saved. First Setting: Not allowed.')
      })
      expect(screen.getByRole('button', { name: /^Save/ })).toHaveTextContent('Save 2')
    })

    it('keeps a number typed while the save runs', async () => {
      const { mutateAsync } = openTwo()
      let finish = () => {}
      mutateAsync.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finish = resolve
        })
      )
      type('2', '5')
      save()
      type('3', '7')
      finish()
      await waitFor(() => {
        expect(screen.queryByDisplayValue('5')).toBeNull()
      })
      expect(screen.getByDisplayValue('7')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Save/ })).toHaveTextContent('Save 1')
    })
  })
})
