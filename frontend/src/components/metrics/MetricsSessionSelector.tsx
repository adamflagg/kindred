/**
 * MetricsSessionSelector - the two session pickers of the metrics module: Who and Length.
 *
 * Consumes MetricsSessionContext. Two pickers (owner, 2026-12-22, "picker A"): Who is the list below, with no lengths
 * in it; Length (All lengths, 1 Week, 2 Week ...) works with At Camp only and is greyed, with its reason written inside,
 * for anything else. ?duration=3-week with no view means At Camp and 3 Week.
 *
 * Several at once (#3513, owner's look 1): every row ticks, a click adds or removes it, "only" leaves just that one, and
 * the page changes when the list closes. The rows and what they pick: pickerRows.ts.
 * - All Summer, then each group as a heading with its sessions under it: At Camp › camp sessions, Quests › quest
 *   sessions, Teens › SCIT / TLI. The headings carry a session count (board 5, option i).
 * - On a page that reads unfiltered data it shows disabled and says so (pick 4B).
 * - A length counts camp sessions only (every page), so a length only teen programs run is not listed.
 */

import { CalendarDays } from 'lucide-react'
import { PickerMulti } from '../../kit/Picker'
import type { ControlState } from './metricsControls'
import { lengthRows, whoRows } from './pickerRows'
import { useMetricsSession } from '../../hooks/useMetricsSession'
import { hasLength } from '../../utils/sessionTypePredicates'
import { DURATION_CATEGORIES } from '../../utils/sessionUtils'
import { lengthFace, namedPick, scopeWho, scopeWords } from '../../pages/metrics/scopeLine'
import { liveOnly } from '../../utils/retired'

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
  const { pick, setPick, isLoading, sessions, durationGroups } = session

  const who = whoRows(pick, {
    camp: session.campSessions,
    quests: session.questSessions,
    teens: session.teenSessions,
  })
  // A length is listed only while a live camp session runs it. (A retired session does not keep its length.)
  const lengths = lengthRows(
    pick,
    DURATION_CATEGORIES.filter((category) =>
      liveOnly(durationGroups.get(category) ?? []).some((s) => hasLength(s.session_type))
    ),
    comparesWith === null
      ? undefined
      : `Each session compares with its own match in ${String(comparesWith)}`
  )

  return (
    <>
      <div className="flex flex-none items-center gap-2" data-tour="retention-session-selector">
        <CalendarDays className="text-muted-foreground h-4 w-4" />
        <PickerMulti
          label="Sessions"
          values={who.values}
          options={who.options}
          onChange={(ticked) => setPick(who.pickOf(ticked))}
          held={{
            face: (ticked) => scopeWho(namedPick(who.pickOf(ticked), sessions)),
            onOnly: (value) => setPick(who.onlyPick(value)),
          }}
          disabled={isLoading || notUsedHere}
          // The scope line under the page title reads the same words (scopeLine.ts).
          faceText={
            notUsedHere ? `${scopeWords(session).label} · not used here` : scopeWho(session)
          }
          look="analytics"
          align="end"
        />
      </div>
      {!notUsedHere && length.shown && (
        <div className="flex-none" data-tour="metrics-length-selector">
          <PickerMulti
            label="Length"
            values={lengths.values}
            options={lengths.options}
            onChange={(ticked) => setPick(lengths.pickOf(ticked))}
            held={{
              face: (ticked) => lengthFace(lengths.pickOf(ticked)),
              onOnly: (value) => setPick(lengths.onlyPick(value)),
            }}
            disabled={isLoading || length.reason !== null}
            faceText={length.reason === null ? lengthFace(pick) : `Length: ${length.reason}`}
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
