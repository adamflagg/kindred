import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

// The real queries: a tab that reads the names itself is drawn from the same read, so a failed one is
// asked again when the tab appears. The page must not take the tab away for that, or it never ends.
const getFullList = vi.fn().mockRejectedValue(new Error('down'))
vi.mock('../lib/pocketbase', () => ({ pb: { collection: () => ({ getFullList }) } }))
const REGISTRY = {
  permissions: [{ codename: 'metrics.geo', short: 'Geographic data', label: 'Geographic data' }],
  areas: [],
}
vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () => Promise.resolve({ ok: true, json: () => Promise.resolve(REGISTRY) }),
    isAuthLoading: false,
  }),
}))

const { usePermissionNames } = await import('./usePermissionNames')
const { usePermissionDescriptions } = await import('./usePermissionDescriptions')

function Tab({ name }: { name: string | undefined }) {
  usePermissionDescriptions()
  return <p>{name}</p>
}
function Page() {
  const names = usePermissionNames()
  if (names.isLoading || !names.data) return <p>Loading</p>
  return <Tab name={names.data.permissions[0]?.short} />
}

it('a failed read of the names shows the default ones and stays, with one more try', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>
  )
  await screen.findByText('Geographic data')
  await new Promise((done) => setTimeout(done, 200))
  expect(screen.getByText('Geographic data')).toBeInTheDocument()
  expect(getFullList).toHaveBeenCalledTimes(2)
})
