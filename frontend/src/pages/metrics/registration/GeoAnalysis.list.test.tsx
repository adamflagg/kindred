/**
 * Registration › Geographic, "The list says it" (owner, 2026-12-26, look review 4 question 5a): the ranking stands
 * beside the map with the counts on the switch over it, and no boxes on top. Two seasons are drawn from the middle
 * instead: losses to the left, gains to the right (question 5a-2).
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { GeoMapProps } from '../../../components/metrics/geo'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import registrationGeoTour from '../../../tours/definitions/registrationGeoTour'
import GeoAnalysis from './GeoAnalysis'

const { setFilter, openOther, drilldowns, maps } = vi.hoisted(() => ({
  setFilter: vi.fn(),
  /** Opens the other season's list. */
  openOther: vi.fn(),
  drilldowns: vi.fn(),
  maps: [] as GeoMapProps[],
}))

vi.mock('../../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../../hooks/useGeoOverrideCoords', () => ({
  useGeoOverrideCoords: () => ({ data: undefined }),
}))
vi.mock('../../../hooks/usePickedParts', () => ({ usePickedParts: () => null }))
vi.mock('../../../hooks/useAddedIn', () => ({ useAddedIn: () => [] }))
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: (options: { otherSeason?: unknown }) => {
    drilldowns(options)
    return { setFilter: options.otherSeason ? openOther : setFilter, drilldownModal: null }
  },
}))
vi.mock('../../../hooks/useMetricsSession', () => ({ useMetricsSession: vi.fn() }))
vi.mock('../../../components/metrics/geo/GeoMap', () => ({
  GeoMap: (props: GeoMapProps) => {
    maps.push(props)
    return <div data-testid="geo-map" />
  },
}))

const DATA = {
  year: 2026,
  by_city: [
    { city: 'Hillcrest, OR', count: 15, percentage: 37.5 },
    { city: 'Riverside, CA', count: 25, percentage: 62.5 },
  ],
  by_school: [{ school: 'Oak Valley Elementary', count: 7, percentage: 17.5 }],
  by_synagogue: [],
}
type Geo = typeof DATA & Record<string, unknown>

const query = (data: Geo | undefined, over: Record<string, unknown> = {}) => ({
  data,
  isLoading: false,
  error: null,
  isPlaceholderData: false,
  refetch: vi.fn(),
  ...over,
})

function show(
  primary: ReturnType<typeof query>,
  comparison: ReturnType<typeof query> | null = null
) {
  vi.mocked(useMetricsSession).mockReturnValue({
    selectedSessionCmId: null,
    activeSessionTypes: ['main', 'embedded', 'ag'],
    compareYear: comparison ? 2025 : null,
    isComparing: comparison !== null,
    durationParam: undefined,
    filterOptions: {},
  } as unknown as ReturnType<typeof useMetricsSession>)
  vi.mocked(useComparisonRegistrationData).mockReturnValue({
    primary,
    comparison,
    isComparing: comparison !== null,
  } as unknown as ReturnType<typeof useComparisonRegistrationData>)
  return render(<GeoAnalysis />)
}

const COMPARED: Geo = {
  ...DATA,
  year: 2025,
  by_city: [
    { city: 'Riverside, CA', count: 32, percentage: 86.5 },
    { city: 'Springfield, IL', count: 5, percentage: 13.5 },
  ],
  prior_basis: 'final',
}
const ranking = () => screen.getByRole('group', { name: 'Ranking' })
const rows = () => screen.getAllByRole('listitem').map((li) => li.textContent)

beforeEach(() => {
  vi.clearAllMocks()
  maps.length = 0
})

describe('GeoAnalysis, one season', () => {
  it('opens on the ranking beside the map, largest first, with nothing to unfold', () => {
    show(query(DATA))
    expect(screen.getByRole('heading', { name: 'Where campers come from' })).toBeInTheDocument()
    expect(screen.getByTestId('geo-map')).toBeInTheDocument()
    expect(rows()).toEqual(['Riverside, CA2562.5%', 'Hillcrest, OR1537.5%'])
  })

  it('puts places with the same number in the order of their names, in every list and in the copied file', async () => {
    const many = (key: string, names: string[]) =>
      names.map((name) => ({ [key]: name, count: name === 'Fresno, CA' ? 9 : 2, percentage: 4 }))
    const writeText = vi.fn(async (_text: string) => {})
    show(
      query({
        ...DATA,
        // One region each: Rest of US, Other CA (the most), International, East Bay, Marin
        by_city: many('city', ['Reno, NV', 'Fresno, CA', 'Basel', 'Oakland, CA', 'Novato, CA']),
        by_school: many('school', ['Oak Valley', 'elm Street', 'Birch']),
        by_synagogue: many('synagogue', ['Temple Oak', 'Other answers', 'Beth Test']),
      } as unknown as Geo)
    )
    const names = () => rows().map((row) => row?.replace(/\d+\.\d%$/, '').replace(/\d$/, ''))
    expect(names()).toEqual(['Fresno, CA', 'Basel', 'Novato, CA', 'Oakland, CA', 'Reno, NV'])
    await userEvent.click(screen.getByRole('button', { name: 'Schools 3' }))
    expect(names()).toEqual(['Birch', 'elm Street', 'Oak Valley'])
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
    vi.unstubAllGlobals()
    expect(writeText.mock.calls[0]![0].split('\n').map((line) => line.split('\t')[0])).toEqual([
      'School',
      ...['Birch', 'elm Street', 'Oak Valley'],
    ])
    await userEvent.click(screen.getByRole('button', { name: 'Synagogues 3' }))
    expect(names()).toEqual(['Beth Test', 'Temple Oak', 'Other answers'])
    await userEvent.click(screen.getByRole('button', { name: 'Regions 5' }))
    expect(names()).toEqual(['Other CA', 'East Bay', 'International', 'Marin', 'Rest of US'])
  })

  it('gives the ranking the height of the map beside it', () => {
    show(query(DATA))
    const height = maps.at(-1)?.height
    expect(height).toBe(600)
    const column = document.querySelector<HTMLElement>('[data-tour="reg-geo-details"] > *')
    expect(column?.style.getPropertyValue('--map-height')).toBe(`${String(height)}px`)
  })

  it('says each count once, on the switch', () => {
    show(query(DATA))
    expect(
      within(ranking())
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['Cities 2', 'Schools 1', 'Synagogues 0', expect.stringMatching(/^Regions \d$/)])
    expect(screen.queryByText(/of campers$/)).toBeNull()
    expect(screen.getAllByRole('checkbox').map((b) => b.closest('label')?.textContent)).toEqual([
      'Cities',
      'Schools',
      'Synagogues',
      'Region zones',
    ])
  })

  it('unticking a layer clears it from the map and leaves the ranking', async () => {
    show(query(DATA))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Cities' }))
    expect(maps.at(-1)?.layers.map((l) => l.category)).toEqual(['school'])
    expect(rows()).toHaveLength(2)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Region zones' }))
    expect(maps.at(-1)?.showRegions).toBe(false)
  })

  it('a row marks its place on the map and opens its campers', async () => {
    show(query(DATA))
    await userEvent.click(screen.getByRole('button', { name: /Riverside, CA/ }))
    expect(maps.at(-1)?.selectedItem).toBe('Riverside, CA')
    expect(setFilter).toHaveBeenCalledExactlyOnceWith({
      type: 'city',
      value: 'Riverside, CA',
      label: 'Riverside, CA',
    })
  })

  it('starts on the first category that has any place', () => {
    show(query({ ...DATA, by_city: [] }))
    expect(rows()).toEqual(['Oak Valley Elementary717.5%'])
    expect(screen.getByRole('button', { name: 'Schools 1' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('draws no controls while it loads, when it failed, or with nothing on file', () => {
    for (const primary of [
      query(undefined, { isLoading: true }),
      query(undefined, { error: new Error('down') }),
      query({ ...DATA, by_city: [], by_school: [] }),
    ]) {
      const view = show(primary)
      expect(screen.getByRole('heading', { name: 'Where campers come from' })).toBeInTheDocument()
      expect(screen.queryByRole('checkbox')).toBeNull()
      expect(screen.queryByRole('group', { name: 'Ranking' })).toBeNull()
      view.unmount()
    }
  })
})

describe('GeoAnalysis, two seasons', () => {
  it('draws the change in place of the map, with no tick boxes and nothing to unfold', () => {
    show(query(DATA), query(COMPARED))
    expect(screen.getByRole('heading', { name: 'Where campers come from' })).toBeInTheDocument()
    expect(screen.queryByTestId('geo-map')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByText(/single-year mode|comparison tables/)).toBeNull()
    expect(screen.getByText('Fewer from 2 cities').parentElement).toHaveTextContent('−12')
    expect(screen.getByText('More from 1 city').parentElement).toHaveTextContent('+15')
    expect(rows()).toEqual([
      'Riverside, CA32 to 25−7',
      'Springfield, ILGone5 to 0−5',
      '+150 to 15NewHillcrest, OR',
    ])
    expect(
      within(ranking())
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['Cities 3', 'Schools 1', 'Synagogues 0', expect.stringMatching(/^Regions \d$/)])
  })

  it("opens this season's campers, and last season's for a place this one has none from", async () => {
    show(query(DATA), query(COMPARED))
    await userEvent.click(screen.getByRole('button', { name: /Riverside, CA/ }))
    const filter = (city: string) => ({ type: 'city', value: city, label: city })
    expect(setFilter).toHaveBeenCalledExactlyOnceWith(filter('Riverside, CA'))
    expect(openOther).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: /Springfield, IL/ }))
    expect(openOther).toHaveBeenCalledExactlyOnceWith(filter('Springfield, IL'))
    expect(setFilter).toHaveBeenCalledOnce()
  })

  it('keeps the ring on a place whose campers are opened twice', async () => {
    show(query(DATA), query(COMPARED))
    const place = () => screen.getByRole('button', { name: /Riverside, CA/ })
    await userEvent.click(place())
    await userEvent.click(place())
    expect(setFilter).toHaveBeenCalledTimes(2)
    expect(place().className).toContain('ring-primary')
  })

  it("reads last season's list on the day its numbers are counted at, and at the final with none", () => {
    show(
      query(DATA),
      query({ ...COMPARED, prior_basis: 'same_point', as_of_date: '2024-12-27', day_offset: 45 })
    )
    const other = () =>
      drilldowns.mock.calls
        .map(([o]) => o as Record<string, unknown>)
        .findLast((o) => o['otherSeason'])
    expect(other()).toMatchObject({
      year: 2025,
      otherSeason: { pickedIn: 2026, asOf: '2024-12-27' },
    })
    show(query(DATA), query(COMPARED))
    expect(other()).toMatchObject({ year: 2025, otherSeason: { pickedIn: 2026, asOf: null } })
  })

  it('draws a season nobody is enrolled for yet against the one before', () => {
    show(query({ ...DATA, by_city: [], by_school: [] }), query(COMPARED))
    expect(screen.queryByText('No Geographic Data')).toBeNull()
    expect(screen.getByText('Fewer from 2 cities').parentElement).toHaveTextContent('−37')
    expect(screen.getByText('No city has more')).toBeInTheDocument()
  })

  it('dims the season on screen while the other year is first read, and draws no change yet', () => {
    show(query(DATA), query(undefined, { isLoading: true }))
    expect(screen.getByText('Loading 2025…')).toBeInTheDocument()
    expect(ranking().closest('[inert]')).not.toBeNull()
    expect(screen.queryByText(/^(Fewer|More) from/)).toBeNull()
  })

  it('keeps this season as one season when the other year was never read, and Try again asks for that year alone', async () => {
    const primary = query(DATA)
    const comparison = query(undefined, { error: new Error('down') })
    show(primary, comparison)
    expect(screen.queryByText(/Failed to load/)).toBeNull()
    expect(screen.getAllByText("Couldn't load 2025, so nothing is compared.")).toHaveLength(1)
    expect(screen.getByTestId('geo-map')).toBeInTheDocument()
    expect(rows()).toHaveLength(2)
    expect(screen.getAllByRole('checkbox')).toHaveLength(4)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(comparison.refetch).toHaveBeenCalledOnce()
    expect(primary.refetch).not.toHaveBeenCalled()
  })

  it('fails the page when this season was never read either, and Try again asks for both', async () => {
    const primary = query(undefined, { error: new Error('gone') })
    const comparison = query(undefined, { error: new Error('down') })
    show(primary, comparison)
    expect(screen.getByText('Failed to load geographic data: gone')).toBeInTheDocument()
    expect(screen.queryByText(/nothing is compared/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(primary.refetch).toHaveBeenCalledOnce()
    expect(comparison.refetch).toHaveBeenCalledOnce()
  })

  it('keeps both years on screen when only a later refresh of the other year fails', () => {
    show(query(DATA), query(COMPARED, { error: new Error('down') }))
    expect(screen.queryByText(/Failed to load/)).toBeNull()
    expect(screen.getByText('Fewer from 2 cities')).toBeInTheDocument()
  })
})

describe('GeoAnalysis, a later refresh that fails', () => {
  const down = { error: new Error('down') }
  const LINE = /The last refresh failed/

  it('of the season on screen keeps the map, the ranking and the tick boxes under one line', async () => {
    const primary = query(DATA, down)
    show(primary)
    expect(screen.getAllByText(LINE)).toHaveLength(1)
    expect(screen.queryByText(/Failed to load/)).toBeNull()
    expect(rows()).toHaveLength(2)
    expect(screen.getAllByRole('checkbox')).toHaveLength(4)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(primary.refetch).toHaveBeenCalledOnce()
  })

  it('of the other year says so in one line over both, and Try again asks for that year alone', async () => {
    const primary = query(DATA)
    const comparison = query(COMPARED, down)
    show(primary, comparison)
    expect(screen.getAllByText(LINE)).toHaveLength(1)
    expect(screen.getByText('Fewer from 2 cities')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(comparison.refetch).toHaveBeenCalledOnce()
    expect(primary.refetch).not.toHaveBeenCalled()
  })

  it('beside another year never read: one line says both, over the season kept', () => {
    show(query(DATA, down), query(undefined, { error: new Error('gone') }))
    expect(screen.queryByText(/Failed to load/)).toBeNull()
    expect(screen.getAllByText(LINE)).toHaveLength(1)
    expect(screen.getByText(LINE)).toHaveTextContent("Couldn't load 2025, so nothing is compared.")
    expect(rows()).toHaveLength(2)
  })
})

describe('the Geographic tour', () => {
  it('finds every one of its stops, with one season and with two', () => {
    for (const comparison of [null, query(COMPARED)]) {
      const view = show(query(DATA), comparison)
      for (const step of registrationGeoTour.steps)
        expect(document.querySelectorAll(String(step.element))).toHaveLength(1)
      view.unmount()
    }
  })

  it('carries a new version, because its stops changed', () => {
    expect(registrationGeoTour.version).toBeGreaterThanOrEqual(3)
  })

  it('says what is on the page: a ranking beside the map, not lists to unfold', () => {
    const words = registrationGeoTour.steps.map((s) => String(s.popover?.description)).join(' ')
    expect(words).not.toMatch(/collapse|expand/i)
    expect(words).toMatch(/click a place/i)
    expect(words).not.toMatch(/table/i)
    expect(words).toMatch(/losses to the left and gains to the right/)
  })
})

describe('GeoAnalysis, "Other answers" (ruling 219)', () => {
  const synagogues = (counts: Record<string, number>) =>
    Object.entries(counts).map(([synagogue, count]) => ({ synagogue, count, percentage: count }))
  const SYNAGOGUES = {
    ...DATA,
    by_synagogue: synagogues({ 'Temple Oak': 1, 'Other answers': 9, 'Beth Test': 3 }),
  } as unknown as Geo

  it('is the last row beside the map however many it holds, and opens its campers', async () => {
    show(query(SYNAGOGUES))
    await userEvent.click(screen.getByRole('button', { name: 'Synagogues 3' }))
    expect(rows()).toEqual(['Beth Test33.0%', 'Temple Oak11.0%', 'Other answers99.0%'])
    await userEvent.click(screen.getByRole('button', { name: /Other answers/ }))
    expect(setFilter).toHaveBeenCalledExactlyOnceWith({
      type: 'synagogue',
      value: 'Other answers',
      label: 'Other answers',
    })
  })
})
