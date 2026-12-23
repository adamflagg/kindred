import { Calendar } from 'lucide-react'
import type { ForecastPoint, WeekOption } from '../../types/forecast'
import { NativeSelect } from '../../kit/NativeSelect'

interface WeekSelectorProps {
  point: ForecastPoint
  onPointChange: (point: ForecastPoint) => void
  weekOptions: WeekOption[]
}

/** Value used in the <select> for live/today mode. */
const TODAY_VALUE = '__today__'

/** What an option reads the page at. An opening's day can also be a week's last, so its name is what's picked. */
const pointOf = (option: WeekOption) => option.opening ?? option.day_offset

export function SnapshotDateSelector({ point, onPointChange, weekOptions }: WeekSelectorProps) {
  if (!weekOptions.length) return null

  // Find the today entry to use as the "live" option
  const todayOption = weekOptions.find((o) => o.is_today)
  const historicalOptions = weekOptions.filter((o) => !o.is_today)

  // Resolve the effective value: if nothing is picked but no today option exists
  // (past season), fall back to the last week
  const lastWeek = historicalOptions.find((o) => !o.opening)
  const effectiveValue =
    point == null
      ? todayOption
        ? TODAY_VALUE
        : lastWeek
          ? String(lastWeek.day_offset)
          : TODAY_VALUE
      : String(point)

  return (
    <div className="flex items-center gap-1.5 text-sm">
      <Calendar className="text-muted-foreground h-3.5 w-3.5" />
      <NativeSelect
        aria-label="Forecast week"
        value={effectiveValue}
        onChange={(e) => {
          const picked = historicalOptions.find((o) => String(pointOf(o)) === e.target.value)
          onPointChange(picked ? pointOf(picked) : null)
        }}
        look="forecastWeek"
      >
        {todayOption && <option value={TODAY_VALUE}>{todayOption.label}</option>}
        {historicalOptions.map((opt) => (
          <option key={pointOf(opt)} value={String(pointOf(opt))}>
            {opt.label}
          </option>
        ))}
      </NativeSelect>
    </div>
  )
}
