/**
 * Season › Scenarios across a season switch, with the REAL draft hook: both seasons' workspaces are already loaded, so
 * nothing unmounts the page but its own key. Only the network and the sibling reads are faked. Fictional only.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import type { ApiAidScenarioWorkspace } from '../../../../types/api-types'
import { KitToaster } from '../../../../kit/Toaster'
import { scenarioDraft, workspace } from './scenarioFixtures'
import { ScenariosTab } from './ScenariosTab'

let year = 2027
const spaces: Record<number, ApiAidScenarioWorkspace> = {
  2027: workspace({ year: 2027, snapshot: null }), // nothing held yet: typing is never recorded, it stays in its box
  2026: workspace({ year: 2026 }),
}
const save = vi.fn((_year: number, body: { document: unknown }) =>
  Promise.resolve(scenarioDraft({ document: body.document as never }))
)
vi.mock('../../../../services/camperships/aidApi', async (original) => ({
  ...(await original<object>()),
  saveAidScenarioDraft: (_f: unknown, of: number, body: { document: unknown }) => save(of, body),
}))
vi.mock('../../../../hooks/useCurrentYear', () => ({ useYear: () => year }))
vi.mock('../../../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
vi.mock('../../../../hooks/camperships/useAidScenarios', () => ({
  useAidScenarios: () => ({ data: spaces[year], isLoading: false, error: null }),
}))
vi.mock('../../../../hooks/camperships/useAidScenarioPricing', async (original) => ({
  ...(await original<object>()),
  useAidScenarioPricing: () => ({
    data: undefined,
    error: null,
    isPlaceholderData: false,
    isFetching: false,
  }),
}))
vi.mock('../../../../hooks/camperships/useAidScenarioCompare', () => ({
  useAidScenarioCompare: () => ({ data: undefined, isLoading: false, error: null }),
}))
vi.mock('../../../../hooks/camperships/useAidRenameOption', () => ({
  useAidRenameOption: () => ({ mutate: vi.fn(), error: null }),
}))
vi.mock('../../../../hooks/camperships/useAidPromotion', () => ({
  useAidScenarioFit: () => ({
    mutate: vi.fn(),
    reset: vi.fn(),
    data: undefined,
    error: null,
    isPending: false,
  }),
  useAidPromotionPreview: () => ({ data: undefined, isLoading: false, error: null }),
  useAidMakeRulesDraft: () => ({ mutate: vi.fn(), isPending: false, reset: vi.fn() }),
}))
vi.mock('../../../../hooks/camperships/useAidDefinitions', () => ({
  useAidDefinitions: () => ({ notes: [], numberOf: () => null, isPending: false, error: null }),
}))
vi.mock('../../../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}))

beforeEach(() => {
  year = 2027
  save.mockClear()
})

it("never carries one season's typing into another season's draft", async () => {
  const client = new QueryClient()
  const page = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ScenariosTab />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const { rerender } = render(page())
  const minimum = () => screen.getByRole('textbox', { name: 'Minimum award' })
  const before = (minimum() as HTMLInputElement).value
  await userEvent.clear(minimum())
  await userEvent.type(minimum(), '777')
  await userEvent.tab()
  expect(save).not.toHaveBeenCalled()
  expect(minimum()).toHaveValue('777')

  year = 2026
  rerender(page())
  expect(minimum()).toHaveValue(before)
  await userEvent.click(minimum())
  await userEvent.tab()
  await act(() => Promise.resolve())
  expect(save).not.toHaveBeenCalled()
})

it('shows the typing again, with why it was not saved, when a save failed after a season switch', async () => {
  spaces[2027] = workspace({ year: 2027 })
  const { promise, reject } = Promise.withResolvers<never>()
  save.mockReturnValueOnce(promise)
  const client = new QueryClient()
  const page = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <KitToaster />
        <ScenariosTab />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const { rerender } = render(page())
  const minimum = () => screen.getByRole('textbox', { name: 'Minimum award' })
  const before = (minimum() as HTMLInputElement).value
  await userEvent.clear(minimum())
  await userEvent.type(minimum(), '777')
  await userEvent.tab()
  expect(save).toHaveBeenCalledTimes(1)

  year = 2026
  rerender(page())
  await act(async () => {
    reject(new Error('The dashboard could not be reached.'))
    await promise.catch(() => undefined)
  })
  expect(
    await screen.findByText(
      "Your change in 2027's Scenarios wasn't saved: The dashboard could not be reached. Open 2027 again to find it as you typed it."
    )
  ).toBeInTheDocument()
  expect(minimum()).toHaveValue(before)

  year = 2027
  rerender(page())
  expect(minimum()).toHaveValue('777')
  expect(screen.getByText('The dashboard could not be reached.')).toBeInTheDocument()
})
