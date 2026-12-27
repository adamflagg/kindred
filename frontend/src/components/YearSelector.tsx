import { Calendar } from 'lucide-react'
import { Spinner } from '../kit/States'
import {
  ListPicker,
  ListPickerButton,
  ListPickerOption,
  ListPickerOptions,
} from '../kit/ListPicker'
import { useCurrentYear } from '../hooks/useCurrentYear'
import { isClosedSeason } from '../utils/closedSeason'

/**
 * `aid` dresses the button and its list in the Camperships kit's white 26px picker (design language
 * §3, §21); Summer and Family Camp keep the shared compact button.
 */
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
        <ListPicker value={currentYear} onChange={setCurrentYear} disabled={isTransitioning}>
          <ListPickerButton
            face={aid ? 'kitSeason' : 'season'}
            className={aid ? undefined : 'min-w-[80px]'}
          >
            {currentYear}
          </ListPickerButton>
          <ListPickerOptions
            look={aid ? 'kit' : 'app'}
            className={aid ? undefined : 'w-auto min-w-[80px]'}
          >
            {availableYears.map((year) => (
              <ListPickerOption
                key={year}
                value={year}
                look={aid ? 'kit' : 'snug'}
                // Owner ruling 2026-10-29: a closed season (older than N-1) reads a shade lighter than the
                // two open ones. No lock mark; it stays selectable.
                muted={closed(year)}
                title={closed(year) ? `${String(year)} is closed: shown as history` : undefined}
              >
                <span>{year}</span>
              </ListPickerOption>
            ))}
          </ListPickerOptions>
        </ListPicker>
      </div>

      {isTransitioning && (
        <div className="bg-background/80 absolute inset-0 flex items-center justify-center rounded-xl">
          <Spinner size="4" tone="primary" />
        </div>
      )}
    </div>
  )
}
