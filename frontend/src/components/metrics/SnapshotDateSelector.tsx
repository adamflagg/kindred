import { Calendar } from 'lucide-react'
import type { ForecastPoint, WeekOption } from '../../types/forecast'
import { Picker } from '../../kit/Picker'
import type { PickerOption, PinnedRow } from '../../kit/pickerWords'
import { isWeek, pointOf } from '../../utils/resolveWeekOffset'

interface WeekSelectorProps {
  point: ForecastPoint
  onPointChange: (point: ForecastPoint) => void
  weekOptions: WeekOption[]
}

/** Today's value in the list: it is read as the season is now, not at its day. */
const TODAY_VALUE = '__today__'

const isPastWeek = (option: WeekOption) => isWeek(option) && !option.is_today

const valueOf = (option: WeekOption) => (option.is_today ? TODAY_VALUE : String(pointOf(option)))

const choice = (option: WeekOption): PickerOption<string> => ({
  value: valueOf(option),
  label: option.label,
  short: option.opening ? 'Day 1' : `Week ${String(option.week_number)}`,
})

/** The key dates: Today, each opening with its first day and its week, and Final. */
function keyDates(options: WeekOption[]): Array<PinnedRow<string>> {
  const alone = (option: WeekOption) => ({ choices: [choice(option)] })
  const openings = options.flatMap((week) =>
    (week.openings ?? []).map(({ opening, label }) => ({ opening, label, week }))
  )
  const inARow = new Set<string | null | undefined>(openings.map(({ opening }) => opening))
  return [
    ...options.filter((o) => o.is_today).map(alone),
    ...openings.map(({ opening, label, week }) => ({
      label,
      choices: [...options.filter((o) => o.opening === opening), week].map(choice),
    })),
    ...options.filter((o) => !isWeek(o) && !inARow.has(o.opening)).map(alone),
  ]
}

/**
 * What Forecast is read at. Every week scrolls, under the month it starts in; the key dates stay in view below them
 * (owner, 2026-12-27). An opening's week is in both, so the weeks have no gap.
 */
export function SnapshotDateSelector({ point, onPointChange, weekOptions }: WeekSelectorProps) {
  if (!weekOptions.length) return null

  // Nothing picked is Today; a season without one (its weeks have run out) shows its last week
  const live = weekOptions.find((o) => o.is_today) ?? weekOptions.find(isWeek)
  const value = point === null ? (live ? valueOf(live) : TODAY_VALUE) : String(point)

  return (
    <div className="flex items-center gap-1.5 text-sm">
      <Calendar className="text-muted-foreground h-3.5 w-3.5" />
      {/* One width whatever is picked, so the row does not move: wide enough for the longest label */}
      <div className="w-[284px]">
        <Picker
          label="Forecast week"
          value={value}
          options={weekOptions
            .filter(isPastWeek)
            .map((o) => ({ ...choice(o), ...(o.month ? { group: o.month } : {}) }))}
          pinned={keyDates(weekOptions)}
          onChange={(next) => {
            const picked = weekOptions.find((o) => valueOf(o) === next)
            onPointChange(!picked || picked.is_today ? null : pointOf(picked))
          }}
          align="end"
          fill
        />
      </div>
    </div>
  )
}
