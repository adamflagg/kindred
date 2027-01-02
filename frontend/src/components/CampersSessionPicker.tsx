/**
 * The Campers list's session picker: Analytics' rows (`metrics/pickerRows.ts`), several at once. The list filters campers
 * the page already holds, so each tick shows at once, with no pause.
 */
import { useState } from 'react'
import { PickerMulti } from '../kit/Picker'
import { namedPick, scopeWho } from '../pages/metrics/scopeLine'
import type { Session } from '../types/app-types'
import { samePick, type AnalyticsPick } from '../utils/analyticsPick'
import { whoRows, type PickerSessions } from './metrics/pickerRows'

export function CampersSessionPicker({
  pick,
  onPick,
  groups,
  sessions,
  waitingFor,
  unread,
}: {
  pick: AnalyticsPick
  onPick: (pick: AnalyticsPick) => void
  /** The season's sessions under each heading. */
  groups: PickerSessions
  /** All of them, in the list's order. */
  sessions: readonly Session[]
  /** The picks' names while the viewed season's own are still loading. */
  waitingFor: string | null
  /** The season's sessions are not read yet. */
  unread: boolean
}) {
  // A retired session's row stays in the open list once unticked, or the rows below would move under the pointer
  const [stays, setStays] = useState<readonly string[]>([])
  const rows = whoRows(pick, groups, stays)
  return (
    <PickerMulti
      label="Session"
      values={rows.values}
      options={rows.options}
      onChange={(ticked) => {
        setStays(rows.options.map((option) => option.value))
        onPick(rows.pickOf(ticked))
      }}
      held={{
        face: (ticked) => scopeWho(namedPick(rows.pickOf(ticked), sessions)),
        shows: (ticked) => samePick(rows.pickOf(ticked), pick),
        atOnce: true,
      }}
      // A tick writes the whole pick, so one before every pick has its row would lose the others
      disabled={unread || waitingFor !== null}
      faceText={waitingFor ?? scopeWho(namedPick(pick, sessions))}
    />
  )
}
