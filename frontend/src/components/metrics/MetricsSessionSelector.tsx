/**
 * MetricsSessionSelector - the two session pickers of the metrics module: Who and Length.
 *
 * Consumes MetricsSessionContext. Two pickers (owner, 2026-12-22, "picker A"): Who is the list below, with no lengths
 * in it; Length (All lengths, 1 Week, 2 Week ...) works with At Camp only and is greyed, with its reason written inside,
 * for anything else. The URL is unchanged: ?duration=3-week with no view still means At Camp and 3 Week.
 *
 * Who, PR 4 shape (owner, 2026-10-14):
 * - All Summer, then each preset as a pickable heading with its sessions under it, one option per
 *   row (pick 2B): At Camp › camp sessions, Quests › quest sessions, Teens › SCIT / TLI.
 * - The headings are the kit Picker's heading level with a session count (board 5, option i).
 * - About ten rows tall (board 7), in Analytics' own button.
 * - On a page that reads unfiltered data it shows disabled and says so (pick 4B).
 * - A length counts camp sessions only (every page), so a length only teen programs run is not listed.
 */

import { CalendarDays } from 'lucide-react'
import { Picker } from '../../kit/Picker'
import type { ControlState } from './metricsControls'
import type { PickerOption } from '../../kit/pickerWords'
import { useMetricsSession } from '../../hooks/useMetricsSession'
import { hasLength, type MetricsViewMode } from '../../utils/sessionTypePredicates'
import { DURATION_CATEGORIES, type DurationCategory } from '../../utils/sessionUtils'
import {
  DURATION_LABELS,
  TEEN_TYPE_LABELS,
  scopeWho,
  scopeWords,
} from '../../pages/metrics/scopeLine'
import { liveOnly } from '../../utils/retired'
import { pickedSessionName } from '../../utils/sessionName'

const ALL_SESSIONS_VALUE = 'all-sessions'
const ALL_QUESTS_VALUE = 'all-quests'
const ALL_SUMMER_VALUE = 'all-summer'
const ALL_TEENS_VALUE = 'all-teens'
const ALL_LENGTHS_VALUE = 'all-lengths'
const DURATION_PREFIX = 'duration:'
const TEEN_PREFIX = 'teen:'

/** Listbox values for view-mode groupings (fallback when no session/teen/duration selected) */
const VIEW_MODE_VALUES: Record<MetricsViewMode, string> = {
  all: ALL_SUMMER_VALUE,
  quests: ALL_QUESTS_VALUE,
  teens: ALL_TEENS_VALUE,
  sessions: ALL_SESSIONS_VALUE,
}

/**
 * The kit popover, about ten rows tall (board 7): ten 26px rows (py-1 + an 18px line) plus the
 * list's p-1. The ruling is the row count; max-h-96 was only the proposed way there, and showed ~14.
 */
export function MetricsSessionSelector({
  notUsedHere = false,
  length = { shown: true, reason: null },
  comparesWith,
  lengthOnlyFilters = false,
}: {
  /** Bunk and Staff Analysis read every cabin: one greyed face reads both pickers. */
  notUsedHere?: boolean
  /** The Length picker's state (metricsControls): greyed, with its reason written inside, for anything but At Camp. */
  length?: ControlState
  /** The one season the page sets this one against, for the words under the Length list; null on a page that spans seasons. */
  comparesWith: number | null
  /** Today and Forecast: a length only filters the session table, whose rows keep their own match. */
  lengthOnlyFilters?: boolean
}) {
  const session = useMetricsSession()
  const {
    selectedSessionCmId,
    selectedDuration,
    isLoading,
    viewMode,
    setViewMode,
    setSelectedSessionCmId,
    setSelectedDuration,
    campSessions,
    questSessions,
    teenSessions,
    durationGroups,
    hasScit,
    hasTli,
    selectedTeenType,
    setSelectedTeenType,
  } = session

  // The scope line under the page title reads the same words (scopeLine.ts).
  const faceText = notUsedHere ? `${scopeWords(session).label} · not used here` : scopeWho(session)

  function currentValue(): string {
    if (selectedSessionCmId) return selectedSessionCmId.toString()
    if (selectedTeenType) return `${TEEN_PREFIX}${selectedTeenType}`
    // A length is At Camp's: the pages count it as At Camp whatever view the link names.
    if (selectedDuration) return ALL_SESSIONS_VALUE
    return VIEW_MODE_VALUES[viewMode]
  }

  const handleChange = (value: string) => {
    // The same pick again changes nothing: At Camp beside a length stays At Camp with that length.
    if (value === currentValue()) return
    if (value === ALL_SESSIONS_VALUE) setViewMode('sessions')
    else if (value === ALL_QUESTS_VALUE) setViewMode('quests')
    else if (value === ALL_SUMMER_VALUE) setViewMode('all')
    else if (value === ALL_TEENS_VALUE) setViewMode('teens')
    else if (value.startsWith(TEEN_PREFIX))
      setSelectedTeenType(value.slice(TEEN_PREFIX.length) as 'scit' | 'tli')
    else setSelectedSessionCmId(Number(value))
  }

  // The picker is where staff CHOOSE, so a session CampMinder no longer returns is not offered (PERSON-RETIRE,
  // OD-08 "the mix"). The context's lists keep it for the reports that read them.
  // The selection you are on stays listed even when retired, or the picker would hold a value matching no option
  // (the same rule as the board's session switcher).
  const offered = <T extends { cm_id: number; retired_at?: string | null | undefined }>(
    rows: T[]
  ) => rows.filter((s) => liveOnly([s]).length > 0 || s.cm_id === selectedSessionCmId)
  const liveCamp = offered(campSessions)
  const liveQuest = offered(questSessions)
  const liveTeen = offered(teenSessions)
  const teenTypes = ([hasScit && 'scit', hasTli && 'tli'] as const).filter(
    (t): t is 'scit' | 'tli' =>
      t !== false && (t === selectedTeenType || liveTeen.some((s) => s.session_type === t))
  )
  const options: Array<PickerOption<string>> = [
    { value: ALL_SUMMER_VALUE, label: 'All Summer' },
    { value: ALL_SESSIONS_VALUE, label: 'At Camp', level: 'heading', count: liveCamp.length },
    ...liveCamp.map((s) => ({
      value: s.cm_id.toString(),
      label: pickedSessionName(s),
      level: 'indent' as const,
    })),
    { value: ALL_QUESTS_VALUE, label: 'Quests', level: 'heading', count: liveQuest.length },
    ...liveQuest.map((s) => ({
      value: s.cm_id.toString(),
      label: pickedSessionName(s),
      level: 'indent' as const,
    })),
    // The Teens view being open keeps its heading too, so the picker never loses the view being shown.
    ...(teenTypes.length > 0 || viewMode === 'teens'
      ? [
          {
            value: ALL_TEENS_VALUE,
            label: 'Teens',
            level: 'heading' as const,
            count: teenTypes.length,
          },
          ...teenTypes.map((t) => ({
            value: `${TEEN_PREFIX}${t}`,
            label: TEEN_TYPE_LABELS[t],
            level: 'indent' as const,
          })),
        ]
      : []),
  ]

  // A length is listed only while a live camp session runs it; the picked length is the one exception, so a saved
  // link to a length no session runs still shows it. (A retired session does not keep its length.)
  const lengthOptions: Array<PickerOption<string>> = [
    {
      value: ALL_LENGTHS_VALUE,
      label: 'All lengths',
      ...(comparesWith === null
        ? {}
        : { note: `Each session compares with its own match in ${String(comparesWith)}` }),
    },
    ...DURATION_CATEGORIES.filter(
      (category) =>
        category === selectedDuration ||
        liveOnly(durationGroups.get(category) ?? []).some((s) => hasLength(s.session_type))
    ).map((category) => ({
      value: `${DURATION_PREFIX}${category}`,
      label: DURATION_LABELS[category],
    })),
  ]
  const handleLengthChange = (value: string) => {
    if (value === ALL_LENGTHS_VALUE) setViewMode('sessions')
    else setSelectedDuration(value.slice(DURATION_PREFIX.length) as DurationCategory)
  }
  const lengthFace =
    length.reason !== null
      ? `Length: ${length.reason}`
      : selectedDuration
        ? DURATION_LABELS[selectedDuration]
        : 'All lengths'

  return (
    <>
      <div className="flex flex-none items-center gap-2" data-tour="retention-session-selector">
        <CalendarDays className="text-muted-foreground h-4 w-4" />
        <Picker
          label="Sessions"
          value={currentValue()}
          options={options}
          onChange={handleChange}
          disabled={isLoading || notUsedHere}
          faceText={faceText}
          look="analytics"
        />
      </div>
      {!notUsedHere && length.shown && (
        <div className="flex-none" data-tour="metrics-length-selector">
          <Picker
            label="Length"
            value={selectedDuration ? `${DURATION_PREFIX}${selectedDuration}` : ALL_LENGTHS_VALUE}
            options={lengthOptions}
            onChange={handleLengthChange}
            disabled={isLoading || length.reason !== null}
            faceText={lengthFace}
            {...(comparesWith === null
              ? {}
              : {
                  footnote: `${
                    lengthOnlyFilters
                      ? 'Each session keeps its own match. The length as a whole compares'
                      : 'Compares'
                  } with every ${String(comparesWith)} session of the same length`,
                })}
            look="analytics"
            align="end"
          />
        </div>
      )}
    </>
  )
}
