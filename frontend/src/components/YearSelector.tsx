import { Calendar } from 'lucide-react'
import { Spinner } from '../kit/States'
import { Picker } from '../kit/Picker'
import { useCurrentYear } from '../hooks/useCurrentYear'
import { isClosedSeason } from '../utils/closedSeason'

/** The season, in the kit's white picker everywhere. `aid`: Camperships' bar has no calendar icon beside it. */
export default function YearSelector({ aid = false }: { aid?: boolean }) {
  const {
    currentYear,
    setCurrentYear,
    availableYears,
    isTransitioning,
    isYearReady,
    configuredYear,
  } = useCurrentYear()
  const closed = (year: number) => isClosedSeason(year, configuredYear)

  // Show loading spinner while waiting for backend year config
  if (!isYearReady || availableYears.length === 0) {
    return (
      <div className="relative">
        <div className="flex items-center gap-2">
          {!aid && <Calendar className="text-primary h-4 w-4 flex-shrink-0" />}
          <div className="flex min-w-[80px] items-center justify-center py-1">
            <Spinner size="4" tone="primary" />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="relative">
      <div className="flex items-center gap-2">
        {!aid && <Calendar className="text-primary h-4 w-4 flex-shrink-0" />}
        <Picker<number>
          label="Season"
          value={currentYear}
          onChange={setCurrentYear}
          disabled={isTransitioning}
          options={availableYears.map((year) => ({
            value: year,
            label: String(year),
            // Owner ruling 2026-10-29: a closed season (older than N-1) reads a shade lighter than the
            // two open ones. No lock mark; it stays selectable.
            ...(closed(year)
              ? { muted: true, title: `${String(year)} is closed: shown as history` }
              : {}),
          }))}
        />
      </div>

      {isTransitioning && (
        <div className="bg-background/80 absolute inset-0 flex items-center justify-center rounded-xl">
          <Spinner size="4" tone="primary" />
        </div>
      )}
    </div>
  )
}
