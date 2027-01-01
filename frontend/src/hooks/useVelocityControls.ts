import { useState, useMemo, useCallback, useEffect } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import type { GenderBasis } from '../types/velocity'
import { GENDER_BASIS_PARAM, parseGenderBasis } from '../components/velocity/velocityGenderSeries'

/**
 * Ticked prior years live in the link as `?priors=` (ruling 6, #3209), so the selection
 * survives reload and carries across Velocity ↔ Cancellations. Absent → the latest prior
 * year, written into the link once the years load; present and empty → none. Deliberately not Registration's `compare=`.
 *
 * While nobody picked a year it moves along with the season (owner, 2026-12-26, ruling 211). A picked year, a
 * deliberate "none" and the year of a copied link stay; once none of those years is an earlier season, the
 * default is back.
 */
const PRIORS_PARAM = 'priors'

/**
 * Every `priors=` this tab wrote by itself since staff last picked. In the link the default reads like a pick, so
 * this is what tells them apart on the next Analytics page, after Back and after a reload.
 */
const OWN_PRIORS_KEY = 'velocity-default-priors'
// A link pasted into a used tab is a pick, also when it opens on another Analytics page: forget what the page
// before it wrote. (jsdom has no navigation timing, whatever the types say.)
const [opened] = (performance as Partial<Performance>).getEntriesByType?.('navigation') ?? []
if ((opened as PerformanceNavigationTiming | undefined)?.type === 'navigate')
  sessionStorage.removeItem(OWN_PRIORS_KEY)

function readOwnPriors(): string[] {
  return JSON.parse(sessionStorage.getItem(OWN_PRIORS_KEY) ?? '[]') as string[]
}
/** The router's key for a page opened cold (typed, pasted or shared link); a reload keeps the key it had. */
const COLD_KEY = 'default'

function parsePriors(raw: string | null, options: number[]): number[] {
  if (raw === null) return options[0] != null ? [options[0]] : []
  const years: number[] = []
  for (const part of raw.split(',')) {
    const year = Number(part)
    if (part !== '' && options.includes(year) && !years.includes(year)) years.push(year)
  }
  return years
}

export function useVelocityControls(availableYears: number[], currentYear: number) {
  const [searchParams, setSearchParams] = useSearchParams()
  // Its state goes along with every write: the layout says from it which picked session this season did not run
  const location = useLocation()
  const [splitByGender, setSplitByGender] = useState(false)

  const priorYearOptions = useMemo(
    () => availableYears.filter((y) => y < currentYear).sort((a, b) => b - a),
    [availableYears, currentYear]
  )

  const priorsRaw = searchParams.get(PRIORS_PARAM)
  const linkedPriorYears = useMemo(
    () => parsePriors(priorsRaw, priorYearOptions),
    [priorsRaw, priorYearOptions]
  )

  // True until staff pick a prior year themselves.
  const [priorsAreDefault, setPriorsAreDefault] = useState(
    () => priorsRaw === null || (location.key !== COLD_KEY && readOwnPriors().includes(priorsRaw))
  )
  // Years picked in another season, none of them earlier than this one: back to the default.
  const pickedNoneUsable =
    Boolean(priorsRaw) && linkedPriorYears.length === 0 && priorYearOptions.length > 0
  if (pickedNoneUsable && !priorsAreDefault) setPriorsAreDefault(true)

  // The default prior year this page dropped for having nothing to compare with (the page says so once),
  // with the season it was dropped in: the notice is that season's, and a pick of staff's own ends it.
  const [dropped, setDropped] = useState<{ year: number; season: number } | null>(null)
  const droppedDefaultPrior = dropped?.season === currentYear ? dropped.year : null

  const defaultPrior = priorYearOptions[0] ?? null
  // The default prior year while it is still only the default; null once staff pick, or when none applies.
  const implicitDefaultPrior =
    priorsAreDefault && droppedDefaultPrior === null ? defaultPrior : null
  // The default comes from the season, not from the link, which is a render behind when the season changes.
  const selectedPriorYears = useMemo(() => {
    if (!priorsAreDefault) return linkedPriorYears
    return implicitDefaultPrior === null ? [] : [implicitDefaultPrior]
  }, [priorsAreDefault, linkedPriorYears, implicitDefaultPrior])

  // Keep the link on the default, so a copied link keeps its comparison year after a newer season exists.
  // Never while options are still empty: that would write `priors=` (none ticked) over the default.
  const ownPriors = defaultPrior === null ? null : String(implicitDefaultPrior ?? '')
  useEffect(() => {
    if (!priorsAreDefault) {
      sessionStorage.removeItem(OWN_PRIORS_KEY)
      return
    }
    if (ownPriors === null) return
    const own = readOwnPriors()
    if (!own.includes(ownPriors))
      sessionStorage.setItem(OWN_PRIORS_KEY, JSON.stringify([...own, ownPriors]))
    if (priorsRaw === ownPriors) return
    setSearchParams(
      (prev) => {
        const newParams = new URLSearchParams(prev)
        newParams.set(PRIORS_PARAM, ownPriors)
        return newParams
      },
      { replace: true, state: location.state as unknown }
    )
  }, [priorsAreDefault, ownPriors, priorsRaw, setSearchParams, location.state])

  // Read-modify-write against the latest params, so consecutive updates compose.
  const updatePriors = useCallback(
    (update: (current: number[]) => number[]) => {
      setPriorsAreDefault(false)
      setDropped(null)
      setSearchParams(
        (prev) => {
          const newParams = new URLSearchParams(prev)
          const current = parsePriors(prev.get(PRIORS_PARAM), priorYearOptions)
          newParams.set(PRIORS_PARAM, update(current).join(','))
          return newParams
        },
        { replace: true, state: location.state as unknown }
      )
    },
    [setSearchParams, location.state, priorYearOptions]
  )

  // Untick the default comparison year without it counting as a pick (it had nothing to compare with).
  const dropDefaultPrior = (year: number) => setDropped({ year, season: currentYear })

  const togglePriorYear = (year: number) => {
    if (splitByGender) {
      // When gender split is on, only allow 1 prior year
      updatePriors((prev) => (prev.includes(year) ? [] : [year]))
    } else {
      updatePriors((prev) =>
        prev.includes(year) ? prev.filter((y) => y !== year) : [...prev, year]
      )
    }
  }

  // #2898 owner answer #78: the Gender picker lives in the link (`gender=identity`), like a tab, so a copied
  // link keeps it; the default (the Gender field) writes nothing.
  const genderBasis = parseGenderBasis(searchParams.get(GENDER_BASIS_PARAM))
  const setGenderBasis = useCallback(
    (basis: GenderBasis) => {
      setSearchParams(
        (prev) => {
          const newParams = new URLSearchParams(prev)
          if (basis === 'identity') newParams.set(GENDER_BASIS_PARAM, basis)
          else newParams.delete(GENDER_BASIS_PARAM)
          return newParams
        },
        { replace: true, state: location.state as unknown }
      )
    },
    [setSearchParams, location.state]
  )

  const handleGenderToggle = (enabled: boolean) => {
    setSplitByGender(enabled)
    // When enabling gender, limit prior years to max 1
    if (enabled && selectedPriorYears.length > 1) {
      updatePriors((prev) => prev.slice(0, 1))
    }
  }

  return {
    selectedPriorYears,
    splitByGender,
    genderBasis,
    setGenderBasis,
    priorYearOptions,
    implicitDefaultPrior,
    dropDefaultPrior,
    droppedDefaultPrior,
    togglePriorYear,
    handleGenderToggle,
  }
}
