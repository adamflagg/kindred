import { Calendar, Loader2, ChevronDown } from 'lucide-react'
import { Listbox, ListboxButton, ListboxOptions, ListboxOption } from '@headlessui/react'
import { useCurrentYear } from '../hooks/useCurrentYear'
import { KIT_PICKER, KIT_PICKER_CHECK, KIT_PICKER_OPTION, KIT_PICKER_OPTIONS } from '../kit/kitType'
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
            <Loader2 className="text-primary h-4 w-4 animate-spin" />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="relative">
      <div className="flex items-center gap-2">
        {!aid && <Calendar className="text-primary h-4 w-4 flex-shrink-0" />}
        <Listbox value={currentYear} onChange={setCurrentYear} disabled={isTransitioning}>
          <div className="relative">
            <ListboxButton
              className={
                aid
                  ? `${KIT_PICKER} disabled:cursor-wait`
                  : 'listbox-button-compact min-w-[80px] disabled:cursor-wait disabled:opacity-50'
              }
            >
              <span>{currentYear}</span>
              <ChevronDown className={`text-muted-foreground ${aid ? 'h-3.5 w-3.5' : 'h-4 w-4'}`} />
            </ListboxButton>
            <ListboxOptions
              transition
              className={aid ? KIT_PICKER_OPTIONS : 'listbox-options w-auto min-w-[80px]'}
            >
              {availableYears.map((year) => (
                <ListboxOption
                  key={year}
                  value={year}
                  // Owner ruling 2026-10-29: a closed season (older than N-1) reads a shade lighter than the
                  // two open ones. No lock mark; it stays selectable.
                  title={closed(year) ? `${String(year)} is closed: shown as history` : undefined}
                  className={[
                    aid ? KIT_PICKER_OPTION : 'listbox-option py-1.5',
                    closed(year) && 'text-muted-foreground',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {({ selected }) => (
                    <>
                      {aid && selected && (
                        <span className={KIT_PICKER_CHECK} aria-hidden>
                          ✓
                        </span>
                      )}
                      <span>{year}</span>
                    </>
                  )}
                </ListboxOption>
              ))}
            </ListboxOptions>
          </div>
        </Listbox>
      </div>

      {isTransitioning && (
        <div className="bg-background/80 absolute inset-0 flex items-center justify-center rounded-xl">
          <Loader2 className="text-primary h-4 w-4 animate-spin" />
        </div>
      )}
    </div>
  )
}
