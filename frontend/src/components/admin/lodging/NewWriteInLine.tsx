/**
 * The line "New write-in…" opens under a filing (kindred#2893): who, which room, and one button
 * that creates the write-in and links the filing. No note or headcount: both stay on the board.
 *
 * The write is the board's own (`useUnitAvailability`), so it lands on the scenario being viewed,
 * or on the live board, and refreshes the board and this tab as a board write-in does.
 *
 * A name the room already holds is LINKED, not written. That write addresses a write-in by room
 * and name, so sending it from here would blank the note and headcount staff gave it on the board.
 */
import { useState } from 'react'

import { useUnitAvailability } from '../../../hooks/useUnitAvailability'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'
import { KIT_FIELD_LOOKS } from '../../../kit/fieldLooks'
import { FilterListPicker } from '../../../kit/ListPicker'
import type {
  JotformActionOutcome,
  JotformQueueEntry,
  JotformWriteInChoice,
} from '../../../types/jotform'
import type { WriteInRoom } from '../../weekend/writeInRooms'

/** Which board the write lands on: `scenario` `''` is the live one. */
export interface WriteInScope {
  year: number
  sessionCmId: number
  scenario: string
}

export function NewWriteInLine({
  item,
  rooms,
  writeIns,
  scope,
  busy,
  onSaving,
  onCreated,
  onLinkExisting,
  onCancel,
}: {
  item: JotformQueueEntry
  rooms: readonly WriteInRoom[]
  writeIns: readonly JotformWriteInChoice[]
  scope: WriteInScope
  /** Something on this row is being saved. */
  busy: boolean
  /** True from the click; false only when the save is refused. */
  onSaving: (saving: boolean) => void
  /** Hears the same filer's other filings it also linked, or null. */
  onCreated: (outcome: JotformActionOutcome) => void
  onLinkExisting: (writeIn: JotformWriteInChoice) => void
  onCancel: () => void
}) {
  const { setAvailability } = useUnitAvailability(scope)
  const [name, setName] = useState(item.submitted_name)
  const [roomId, setRoomId] = useState('')
  const occupantName = name.trim()
  const room = rooms.find((option) => option.unitId === roomId)
  const existing = writeIns.find(
    (option) => option.unit_id === room?.unitId && option.occupant_name === occupantName
  )

  const save = () => {
    if (busy || room === undefined || occupantName === '') return
    if (existing !== undefined) {
      onLinkExisting(existing)
      return
    }
    onSaving(true)
    setAvailability({
      unitId: room.unitId,
      unitName: room.name,
      familyAvailable: false,
      occupantName,
      reason: '',
      partySize: null,
      previousOccupantName: null,
      jotformSubmissionId: item.submission_id,
    }).then(onCreated, () => {
      // The hook has said why, in a toast.
      onSaving(false)
    })
  }

  return (
    <form
      className="flex basis-full flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <input
        type="text"
        aria-label={`Write-in name for ${item.submitted_name}`}
        className={`${KIT_FIELD_LOOKS.lodging} w-56`}
        value={name}
        disabled={busy}
        onChange={(event) => {
          setName(event.target.value)
        }}
      />
      <FilterListPicker
        face="row"
        aria-label={`Room for ${item.submitted_name}`}
        className="w-56"
        placeholder="Choose a room…"
        noMatch="No room matches"
        value={roomId}
        choices={rooms.map((option) => ({
          value: option.unitId,
          label: option.name,
          detail: option.fullness,
        }))}
        onChange={setRoomId}
        disabled={busy}
      />
      <button
        type="submit"
        className={BUTTON_LOOK.outlineMd}
        disabled={busy || room === undefined || occupantName === ''}
      >
        {existing === undefined ? 'Create and link' : `Link to ${existing.occupant_name}`}
      </button>
      <button
        type="button"
        className={BUTTON_LOOK.actionLinkPrimary}
        disabled={busy}
        onClick={onCancel}
      >
        Cancel
      </button>
      {existing !== undefined && (
        <p className="text-muted-foreground basis-full text-xs">
          {`${existing.occupant_name} is already written in to ${existing.unit_name ?? ''}. The form will be linked to them.`}
        </p>
      )}
    </form>
  )
}
