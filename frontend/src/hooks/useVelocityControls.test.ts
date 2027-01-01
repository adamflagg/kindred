import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { renderHook, act } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router'
import { useVelocityControls } from './useVelocityControls'

const availableYears = [2022, 2023, 2024, 2025, 2026]
const currentYear = 2026

type Entry = string | { search: string; state: unknown }
function renderControls(initialEntry: Entry, years = availableYears, year = currentYear) {
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(MemoryRouter, { initialEntries: [initialEntry] }, children)
  return renderHook(
    () => {
      const controls = useVelocityControls(years, year)
      const location = useLocation()
      return { ...controls, search: location.search, state: location.state as unknown }
    },
    { wrapper }
  )
}

/** Starts with no prior year ticked (`priors=` present and empty). */
const NONE = '/?priors='

beforeEach(() => sessionStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('useVelocityControls', () => {
  it('computes priorYearOptions as years < currentYear, sorted descending', () => {
    const { result } = renderControls(NONE)
    expect(result.current.priorYearOptions).toEqual([2025, 2024, 2023, 2022])
  })

  // Ruling 6 (owner, 2026-10-14): the latest prior year is ticked by default. This test used
  // to read "initializes with empty selectedPriorYears and splitByGender=false".
  it('initializes with the latest prior year ticked and splitByGender=false when priors is absent', () => {
    const { result } = renderControls('/')
    expect(result.current.selectedPriorYears).toEqual([2025])
    expect(result.current.splitByGender).toBe(false)
  })

  // CodeRabbit on #3215: the implicit default must reach the link, or a copied link silently
  // switches comparison year once a newer season exists (Decision 6: "kept in the link").
  it('writes the default latest prior year into the link when priors is absent', () => {
    const { result } = renderControls('/?session=5')
    const params = new URLSearchParams(result.current.search)
    expect(params.get('priors')).toBe('2025')
    expect(params.get('session')).toBe('5')
  })

  // The layout says which picked session the season did not run from it (#3513): a write of this page's own took it away
  it('keeps what the address change before it left for the page to say', () => {
    const state = { notRun: [1004] }
    const { result } = renderControls({ search: '?session=5', state })
    expect(result.current.search).toContain('priors=2025')
    expect(result.current.state).toEqual(state)
    act(() => result.current.togglePriorYear(2024))
    act(() => result.current.setGenderBasis('identity'))
    expect(result.current.state).toEqual(state)
  })

  it('does not write an empty priors while the year list is still loading', () => {
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(MemoryRouter, { initialEntries: ['/'] }, children)
    const { result, rerender } = renderHook(
      ({ years }: { years: number[] }) => {
        const controls = useVelocityControls(years, currentYear)
        const location = useLocation()
        return { ...controls, search: location.search }
      },
      { wrapper, initialProps: { years: [] as number[] } }
    )
    expect(new URLSearchParams(result.current.search).has('priors')).toBe(false)
    rerender({ years: availableYears })
    expect(new URLSearchParams(result.current.search).get('priors')).toBe('2025')
    expect(result.current.selectedPriorYears).toEqual([2025])
  })

  // The Cancellation Velocity page drops a default comparison year that has no history, but honours a year
  // staff ticked themselves: it needs to know which one the selection is.
  it('names the default prior year while the selection is only the default', () => {
    expect(renderControls('/').result.current.implicitDefaultPrior).toBe(2025)
    expect(renderControls('/?priors=2025').result.current.implicitDefaultPrior).toBeNull()
    expect(renderControls(NONE).result.current.implicitDefaultPrior).toBeNull()
  })

  it('stops calling it the default once staff tick a year', () => {
    const { result } = renderControls('/')
    act(() => result.current.togglePriorYear(2024))
    expect(result.current.implicitDefaultPrior).toBeNull()
  })

  it('dropDefaultPrior unticks the default and leaves a link with no comparison', () => {
    const { result } = renderControls('/')
    act(() => result.current.dropDefaultPrior(2025))
    expect(result.current.selectedPriorYears).toEqual([])
    expect(new URLSearchParams(result.current.search).get('priors')).toBe('')
    expect(result.current.implicitDefaultPrior).toBeNull()
    expect(result.current.droppedDefaultPrior).toBe(2025)
  })

  // CodeRabbit on #3304: the "2025 has no cancellation history" notice belongs to the season it was dropped
  // in and to the untouched default; it must not follow staff to another season or come back after a pick.
  it('forgets the dropped year when the viewed season changes', () => {
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(MemoryRouter, { initialEntries: ['/'] }, children)
    const { result, rerender } = renderHook(
      ({ year }: { year: number }) => useVelocityControls(availableYears, year),
      { wrapper, initialProps: { year: 2026 } }
    )
    act(() => result.current.dropDefaultPrior(2025))
    expect(result.current.droppedDefaultPrior).toBe(2025)
    rerender({ year: 2025 })
    expect(result.current.droppedDefaultPrior).toBeNull()
  })

  it('forgets the dropped year once staff tick a year themselves', () => {
    const { result } = renderControls('/')
    act(() => result.current.dropDefaultPrior(2025))
    act(() => result.current.togglePriorYear(2024))
    act(() => result.current.togglePriorYear(2024))
    expect(result.current.selectedPriorYears).toEqual([])
    expect(result.current.droppedDefaultPrior).toBeNull()
  })

  it('ticks nothing when priors is present and empty', () => {
    const { result } = renderControls(NONE)
    expect(result.current.selectedPriorYears).toEqual([])
  })

  it('reads a comma list from priors, dropping years that are not options', () => {
    const { result } = renderControls('/?priors=2024,2023,1999,2026,abc')
    expect(result.current.selectedPriorYears).toEqual([2024, 2023])
  })

  it('ticks nothing by default when there is no prior year to offer', () => {
    const { result } = renderControls('/', [2026], 2026)
    expect(result.current.selectedPriorYears).toEqual([])
  })

  it('writes the selection to priors and leaves compare= and other params alone', () => {
    const { result } = renderControls('/?compare=2023&session=5')
    act(() => result.current.togglePriorYear(2024))
    const params = new URLSearchParams(result.current.search)
    expect(params.get('priors')).toBe('2025,2024')
    expect(params.get('compare')).toBe('2023')
    expect(params.get('session')).toBe('5')
    expect(result.current.selectedPriorYears).toEqual([2025, 2024])
  })

  it('writes an empty priors when the default year is unticked, so the link keeps "none"', () => {
    const { result } = renderControls('/')
    act(() => result.current.togglePriorYear(2025))
    expect(result.current.selectedPriorYears).toEqual([])
    expect(new URLSearchParams(result.current.search).get('priors')).toBe('')
  })

  it('togglePriorYear adds a year when not selected', () => {
    const { result } = renderControls(NONE)
    act(() => result.current.togglePriorYear(2025))
    expect(result.current.selectedPriorYears).toEqual([2025])
  })

  it('togglePriorYear removes a year when already selected', () => {
    const { result } = renderControls(NONE)
    act(() => result.current.togglePriorYear(2025))
    act(() => result.current.togglePriorYear(2025))
    expect(result.current.selectedPriorYears).toEqual([])
  })

  it('allows multiple prior years when gender split is off', () => {
    const { result } = renderControls(NONE)
    act(() => result.current.togglePriorYear(2025))
    act(() => result.current.togglePriorYear(2024))
    expect(result.current.selectedPriorYears).toEqual([2025, 2024])
  })

  it('limits to 1 prior year when gender split is on', () => {
    const { result } = renderControls(NONE)
    act(() => result.current.handleGenderToggle(true))
    act(() => result.current.togglePriorYear(2025))
    act(() => result.current.togglePriorYear(2024))
    // Second toggle replaces the first (not appends)
    expect(result.current.selectedPriorYears).toEqual([2024])
  })

  it('handleGenderToggle(true) trims prior years to 1 if multiple selected', () => {
    const { result } = renderControls(NONE)
    act(() => result.current.togglePriorYear(2025))
    act(() => result.current.togglePriorYear(2024))
    expect(result.current.selectedPriorYears).toHaveLength(2)
    act(() => result.current.handleGenderToggle(true))
    expect(result.current.selectedPriorYears).toEqual([2025])
    expect(result.current.splitByGender).toBe(true)
    expect(new URLSearchParams(result.current.search).get('priors')).toBe('2025')
  })

  it('handleGenderToggle(false) does not change selected prior years', () => {
    const { result } = renderControls(NONE)
    act(() => result.current.togglePriorYear(2025))
    act(() => result.current.handleGenderToggle(true))
    act(() => result.current.handleGenderToggle(false))
    expect(result.current.selectedPriorYears).toEqual([2025])
    expect(result.current.splitByGender).toBe(false)
  })

  it('returns empty priorYearOptions when no years < currentYear', () => {
    const { result } = renderControls('/', [2026], 2026)
    expect(result.current.priorYearOptions).toEqual([])
  })

  it('keeps the same selectedPriorYears array across renders while the URL is unchanged', () => {
    const { result, rerender } = renderControls('/?priors=2024')
    const first = result.current.selectedPriorYears
    rerender()
    expect(result.current.selectedPriorYears).toBe(first)
  })

  // Owner ruling 211 (2026-12-26): the comparison year moves along with the season while nobody picked it.
  describe('when the season changes', () => {
    const seasons = [2023, 2024, 2025, 2026, 2027]

    /** One browser tab: `open` starts it on a link, `setSeason` is the season picker, `goTo` the page tabs. */
    function openTab(
      entry: string | { search: string; key: string },
      season: number,
      useControls = useVelocityControls
    ) {
      const seen: Array<{ year: number; compared: string }> = []
      const shown: { current: ReturnType<typeof useVelocityControls> | null } = { current: null }
      const Page = () => {
        const year = season
        const controls = useControls(seasons, year)
        seen.push({ year, compared: controls.selectedPriorYears.join(',') })
        shown.current = controls
        return null
      }
      const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(
          MemoryRouter,
          {
            initialEntries: [
              typeof entry === 'string' ? `/velocity${entry}` : { pathname: '/velocity', ...entry },
            ],
          },
          children
        )
      const { result, rerender } = renderHook(() => ({ nav: useNavigate(), at: useLocation() }), {
        wrapper: ({ children }: { children: ReactNode }) =>
          wrapper({ children: [children, createElement(Pages, { key: 'pages' })] }),
      })
      function Pages() {
        // Keyed, so each page starts afresh, as the two real pages do.
        const page = (key: string) => createElement(Page, { key })
        return createElement(
          Routes,
          null,
          createElement(Route, { key: 'v', path: '/velocity', element: page('v') }),
          createElement(Route, { key: 'c', path: '/cancellations', element: page('c') }),
          createElement(Route, { key: 'o', path: '/overview', element: null })
        )
      }
      return {
        /** Every season and comparison drawn, in order: a wrong one is a wasted ask to the server. */
        seen,
        controls: () => {
          if (!shown.current) throw new Error('no page is open')
          return shown.current
        },
        link: () => new URLSearchParams(result.current.at.search).get('priors'),
        search: () => result.current.at.search,
        setSeason: (year: number) => {
          season = year
          rerender()
        },
        goTo: (path: string) => act(() => void result.current.nav(path + result.current.at.search)),
        /** The browser's Back. The season is in the link too, so it goes back in the same step. */
        back: (year: number) =>
          act(() => {
            season = year
            void result.current.nav(-1)
          }),
      }
    }

    it.each([
      [2027, 2026, 2025],
      [2026, 2027, 2026],
    ])('%i to %i compares with %i', (from, to, prior) => {
      const tab = openTab('', from)
      tab.setSeason(to)
      expect(tab.controls().selectedPriorYears).toEqual([prior])
      expect(tab.link()).toBe(String(prior))
      expect(tab.controls().implicitDefaultPrior).toBe(prior)
      expect(tab.seen.filter((s) => s.year === to && s.compared !== String(prior))).toEqual([])
    })

    it('keeps a year staff picked while it is still an earlier season', () => {
      const tab = openTab('', 2026)
      act(() => tab.controls().togglePriorYear(2025))
      act(() => tab.controls().togglePriorYear(2024))
      tab.setSeason(2027)
      expect(tab.controls().selectedPriorYears).toEqual([2024])
      expect(tab.link()).toBe('2024')
    })

    it('keeps the latest year when staff ticked it themselves', () => {
      const tab = openTab('', 2026)
      act(() => tab.controls().togglePriorYear(2025))
      act(() => tab.controls().togglePriorYear(2025))
      tab.setSeason(2027)
      expect(tab.controls().selectedPriorYears).toEqual([2025])
    })

    it('keeps the picked years that are still earlier seasons', () => {
      const tab = openTab('?priors=2026,2024', 2027)
      tab.setSeason(2026)
      expect(tab.controls().selectedPriorYears).toEqual([2024])
      expect(tab.controls().implicitDefaultPrior).toBeNull()
    })

    it('goes back to the default when no picked year is an earlier season any more', () => {
      const tab = openTab('?priors=2026', 2027)
      tab.setSeason(2026)
      expect(tab.controls().selectedPriorYears).toEqual([2025])
      expect(tab.link()).toBe('2025')
      // It is the default from here on, so it moves along again.
      tab.setSeason(2027)
      expect(tab.controls().selectedPriorYears).toEqual([2026])
    })

    it('keeps "none" when staff unticked every year', () => {
      const tab = openTab('', 2027)
      act(() => tab.controls().togglePriorYear(2026))
      tab.setSeason(2026)
      expect(tab.controls().selectedPriorYears).toEqual([])
      expect(tab.link()).toBe('')
    })

    it('keeps the year of a copied link, also when the page would have chosen another', () => {
      const tab = openTab('?priors=2025', 2027)
      expect(tab.controls().selectedPriorYears).toEqual([2025])
      tab.goTo('/cancellations')
      expect(tab.controls().selectedPriorYears).toEqual([2025])
      expect(tab.link()).toBe('2025')
    })

    it('a copied link is a pick even in a tab whose own default was the same year', () => {
      openTab('', 2026)
      const tab = openTab('?priors=2025', 2027)
      expect(tab.controls().selectedPriorYears).toEqual([2025])
      tab.goTo('/cancellations')
      expect(tab.controls().selectedPriorYears).toEqual([2025])
    })

    it('the default is still only the default on the other page', () => {
      const tab = openTab('', 2026)
      tab.goTo('/cancellations')
      expect(tab.controls().implicitDefaultPrior).toBe(2025)
      tab.setSeason(2027)
      expect(tab.controls().selectedPriorYears).toEqual([2026])
      tab.goTo('/velocity')
      expect(tab.controls().implicitDefaultPrior).toBe(2026)
    })

    it('moves along when the season changed on another Analytics page', () => {
      const tab = openTab('', 2026)
      tab.goTo('/overview')
      tab.setSeason(2027)
      tab.goTo('/velocity')
      expect(tab.controls().selectedPriorYears).toEqual([2026])
      expect(tab.link()).toBe('2026')
    })

    it('a picked year is still a pick on the other page', () => {
      const tab = openTab('', 2027)
      act(() => tab.controls().togglePriorYear(2026))
      act(() => tab.controls().togglePriorYear(2026))
      tab.goTo('/cancellations')
      expect(tab.controls().implicitDefaultPrior).toBeNull()
    })

    it('a reload does not turn the default into a pick', () => {
      const before = openTab('', 2026)
      // The browser gives a reloaded page its history key back; a link opened cold has none.
      const tab = openTab({ search: before.search(), key: 'kept' }, 2026)
      tab.setSeason(2027)
      expect(tab.controls().selectedPriorYears).toEqual([2026])
    })

    it('going Back does not turn the default into a pick', () => {
      const tab = openTab('', 2026)
      tab.goTo('/cancellations')
      tab.setSeason(2027)
      tab.back(2026)
      expect(tab.link()).toBe('2025')
      expect(tab.controls().implicitDefaultPrior).toBe(2025)
      tab.setSeason(2027)
      expect(tab.controls().selectedPriorYears).toEqual([2026])
    })

    it('a pick made after the default is still a pick on the other page and after going Back', () => {
      const tab = openTab('', 2026)
      tab.setSeason(2027)
      act(() => tab.controls().togglePriorYear(2026))
      act(() => tab.controls().togglePriorYear(2025))
      tab.goTo('/cancellations')
      expect(tab.controls().implicitDefaultPrior).toBeNull()
      tab.back(2027)
      expect(tab.controls().selectedPriorYears).toEqual([2025])
      expect(tab.controls().implicitDefaultPrior).toBeNull()
    })

    it.each([
      ['navigate', 2025],
      ['reload', 2026],
    ])(
      'a tab opened again by %s on another Analytics page compares with %i',
      async (type, prior) => {
        const before = openTab('', 2026)
        vi.stubGlobal('performance', { getEntriesByType: () => [{ type }] })
        vi.resetModules()
        const fresh = await import('./useVelocityControls')
        // Clicked through to from the page the link opened on, so the router's key is no longer the cold one.
        const tab = openTab(
          { search: before.search(), key: 'clicked' },
          2027,
          fresh.useVelocityControls
        )
        expect(tab.controls().selectedPriorYears).toEqual([prior])
      }
    )

    it('a default dropped for having no history comes back in another season', () => {
      const tab = openTab('', 2026)
      act(() => tab.controls().dropDefaultPrior(2025))
      expect(tab.link()).toBe('')
      tab.setSeason(2027)
      expect(tab.controls().selectedPriorYears).toEqual([2026])
      expect(tab.controls().droppedDefaultPrior).toBeNull()
      expect(tab.link()).toBe('2026')
    })

    it('a default Cancellations dropped is not a "none" on Velocity', () => {
      const tab = openTab('', 2026)
      tab.goTo('/cancellations')
      act(() => tab.controls().dropDefaultPrior(2025))
      tab.goTo('/velocity')
      expect(tab.controls().selectedPriorYears).toEqual([2025])
      expect(tab.controls().implicitDefaultPrior).toBe(2025)
    })

    it('leaves the link alone in the first season, which has no earlier one', () => {
      const tab = openTab('', 2024)
      tab.setSeason(2023)
      expect(tab.controls().selectedPriorYears).toEqual([])
      expect(tab.link()).toBe('2023')
      tab.setSeason(2025)
      expect(tab.controls().selectedPriorYears).toEqual([2024])
    })
  })

  describe('gender basis (#2898 owner answer #78)', () => {
    it('defaults to the Gender field, with nothing in the link', () => {
      const { result } = renderControls(NONE)
      expect(result.current.genderBasis).toBe('field')
      expect(new URLSearchParams(result.current.search).has('gender')).toBe(false)
    })

    it('reads gender=identity from the link', () => {
      const { result } = renderControls('/?priors=&gender=identity')
      expect(result.current.genderBasis).toBe('identity')
    })

    it('writes identity into the link and removes it again for the Gender field', () => {
      const { result } = renderControls('/?priors=2025')
      act(() => result.current.setGenderBasis('identity'))
      expect(result.current.genderBasis).toBe('identity')
      expect(new URLSearchParams(result.current.search).get('gender')).toBe('identity')
      expect(new URLSearchParams(result.current.search).get('priors')).toBe('2025')
      act(() => result.current.setGenderBasis('field'))
      expect(result.current.genderBasis).toBe('field')
      expect(new URLSearchParams(result.current.search).has('gender')).toBe(false)
    })
  })
})
