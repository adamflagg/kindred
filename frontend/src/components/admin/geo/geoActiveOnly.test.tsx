/**
 * "Active enrollees only" changes both lists on Geo Data (owner, 2026-12-26). The real hooks and the real requests:
 * the box has to reach every read whose number it changes, and each answer needs its own place in the cache.
 */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { expectOneRow } from '../../../test/listRow'
import { GeoManagementPage } from './GeoManagementPage'

const asked = vi.hoisted((): string[] => [])

const GAPS = {
  matched: 2,
  canonical_no_coords: [],
  non_canonical_grouped: [],
  non_canonical_ungrouped: [],
  total_gaps: 0,
}
const entry = (canonical_name: string, camper_count: number) => ({
  canonical_name,
  city: '',
  state: '',
  country: '',
  source: 'nces',
  has_coords: true,
  camper_count,
})

// Enrolled campers only, then everybody: which name is the most popular turns round.
const ENTRIES = {
  true: [entry('Hillcrest High', 3), entry('Riverside Elementary', 0)],
  false: [entry('Riverside Elementary', 5), entry('Hillcrest High', 4)],
}
const spellings = (count: number) => ({
  canonical_name: 'Riverside Elementary',
  city: '',
  state: '',
  sources: [{ original_value: 'riverside elem', count, confidence: 0.9, state_distribution: {} }],
})

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('../../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../../hooks/useGeoSavedNames', () => ({ useSavedNames: () => ({ data: [] }) }))

beforeEach(() => {
  asked.length = 0
  fetchWithAuth.mockReset().mockImplementation((path: string) => {
    asked.push(path)
    const url = new URL(path, 'http://geo.test')
    const active = url.searchParams.get('active_only') === 'true'
    const body = url.pathname.endsWith('/sources')
      ? spellings(active ? 0 : 5)
      : url.pathname.endsWith('/canonicals')
        ? { results: ENTRIES[active ? 'true' : 'false'] }
        : GAPS
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))
  })
})

function renderPage() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={['/manage/geo/schools']}>
        <GeoManagementPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return userEvent.setup()
}

const right = () => within(screen.getByTestId('right-panel'))
const rows = () =>
  right()
    .getAllByTestId('canonical-row')
    .map((row) => row.textContent)
const box = () => screen.getByRole('checkbox', { name: 'Active enrollees only' })

describe('Active enrollees only', () => {
  it('counts, and sorts Popular, by the campers it leaves, and keeps a name none of them has', async () => {
    const user = renderPage()
    await waitFor(() => {
      expect(rows()).toEqual(['Hillcrest HighNCES3', 'Riverside ElementaryNCES0'])
    })

    await user.click(box())
    await waitFor(() => {
      expect(rows()).toEqual(['Riverside ElementaryNCES5', 'Hillcrest HighNCES4'])
    })
  })

  it('reaches the spellings under a name', async () => {
    const user = renderPage()
    await user.click(await right().findByText('Riverside Elementary'))
    const spelling = async () => (await right().findByText('riverside elem')).parentElement
    expect(await spelling()).toHaveTextContent('riverside elem090%')

    await user.click(box())
    await waitFor(async () => {
      expect(await spelling()).toHaveTextContent('riverside elem590%')
    })
  })

  it('reaches the merge box, whose numbers are the same ones', async () => {
    const user = renderPage()
    await right().findByText('Riverside Elementary')
    await user.click(right().getAllByRole('button', { name: 'Merge canonical' })[1]!)
    expect(await within(screen.getByRole('dialog')).findByText('3')).toBeInTheDocument()
  })

  it('asks for the other tabs with the box as it stands, so opening one needs no second read', async () => {
    const user = renderPage()
    await right().findByText('Riverside Elementary')
    const cities = () => asked.filter((path) => path.includes('/canonicals?category=city'))
    await waitFor(() => {
      expect(cities()).toHaveLength(1)
    })
    expect(cities()[0]).toContain('active_only=true')

    await user.click(screen.getByRole('link', { name: 'Cities' }))
    await right().findByText('Hillcrest High')
    expect(cities()).toHaveLength(1)
  })
})

describe('the list of entries', () => {
  it('has one row: its name, the sort, then the small search at the right', async () => {
    renderPage()
    const search = await right().findByPlaceholderText('Search entries...')
    expectOneRow(
      right().getByText('Canonical Entries'),
      right().getByRole('button', { name: 'Popular' }),
      search
    )
    expect(search).toHaveClass('h-[26px]')
  })
})
