/**
 * MetricsSessionSelector - Unified session picker for the metrics module.
 *
 * Consumes MetricsSessionContext. PR 4 shape (owner, 2026-10-14):
 * - All Summer, then each preset as a pickable heading with its sessions under it, one option per
 *   row (pick 2B): At Camp › camp sessions, Quests › quest sessions, Teens › SCIT / TLI.
 * - The headings are the kit AidPicker's heading level with a session count (board 5, option i).
 * - By Duration stays a plain, unpickable label: the contrast that shows the headings are choices.
 * - About ten rows tall (board 7), in Analytics' own button.
 * - On a page that reads unfiltered data it shows disabled and says so (pick 4B).
 */

import { CalendarDays } from 'lucide-react'
import { AidPicker } from '../camperships/kit/AidPicker'
import { CS_PICKER_OPTIONS } from '../camperships/kit/csType'
import type { AidPickerOption } from '../camperships/kit/pickerWords'
import { useMetricsSession } from '../../hooks/useMetricsSession'
import type { MetricsViewMode } from '../../utils/sessionTypePredicates'
import type { DurationCategory } from '../../utils/sessionUtils'
import { DURATION_LABELS, TEEN_TYPE_LABELS, scopeWords } from '../../pages/metrics/scopeLine'
import { liveOnly } from '../../utils/retired'

const ALL_SESSIONS_VALUE = 'all-sessions'
const ALL_QUESTS_VALUE = 'all-quests'
const ALL_SUMMER_VALUE = 'all-summer'
const ALL_TEENS_VALUE = 'all-teens'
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
const LIST_CLASS = CS_PICKER_OPTIONS.replace('max-h-[260px]', 'max-h-[270px]')

export function MetricsSessionSelector({ notUsedHere = false }: { notUsedHere?: boolean } = {}) {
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
  const label = scopeWords(session).label
  const faceText = notUsedHere ? `${label} · not used here` : label

  function currentValue(): string {
    if (selectedSessionCmId) return selectedSessionCmId.toString()
    if (selectedTeenType) return `${TEEN_PREFIX}${selectedTeenType}`
    if (selectedDuration) return `${DURATION_PREFIX}${selectedDuration}`
    return VIEW_MODE_VALUES[viewMode]
  }

  const handleChange = (value: string) => {
    if (value === ALL_SESSIONS_VALUE) setViewMode('sessions')
    else if (value === ALL_QUESTS_VALUE) setViewMode('quests')
    else if (value === ALL_SUMMER_VALUE) setViewMode('all')
    else if (value === ALL_TEENS_VALUE) setViewMode('teens')
    else if (value.startsWith(TEEN_PREFIX))
      setSelectedTeenType(value.slice(TEEN_PREFIX.length) as 'scit' | 'tli')
    else if (value.startsWith(DURATION_PREFIX))
      setSelectedDuration(value.slice(DURATION_PREFIX.length) as DurationCategory)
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
  const options: Array<AidPickerOption<string>> = [
    { value: ALL_SUMMER_VALUE, label: 'All Summer' },
    { value: ALL_SESSIONS_VALUE, label: 'At Camp', level: 'heading', count: liveCamp.length },
    ...liveCamp.map((s) => ({
      value: s.cm_id.toString(),
      label: s.name,
      level: 'indent' as const,
    })),
    { value: ALL_QUESTS_VALUE, label: 'Quests', level: 'heading', count: liveQuest.length },
    ...liveQuest.map((s) => ({
      value: s.cm_id.toString(),
      label: s.name,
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
    // A duration is listed only while a live session is in it; the selected duration is the one exception.
    // (A selected retired session does not keep its duration: the session row itself stays listed.)
    ...[...durationGroups.entries()]
      .filter(([category, group]) => category === selectedDuration || liveOnly(group).length > 0)
      .map(([category]) => ({
        value: `${DURATION_PREFIX}${category}`,
        label: DURATION_LABELS[category],
        group: 'By Duration',
      })),
  ]

  return (
    <div className="flex items-center gap-2" data-tour="retention-session-selector">
      <CalendarDays className="text-muted-foreground h-4 w-4" />
      <AidPicker
        label="Sessions"
        value={currentValue()}
        options={options}
        onChange={handleChange}
        disabled={isLoading || notUsedHere}
        faceText={faceText}
        buttonClassName="listbox-button min-w-[180px] disabled:cursor-not-allowed disabled:opacity-50"
        listClassName={LIST_CLASS}
      />
    </div>
  )
}
