/** Which season a January or February retreat counts toward: the winter it belongs to, or where CampMinder filed it. */
import { CalendarArrowUp } from 'lucide-react'
import { useId, useState } from 'react'
import { ChoiceRow } from '../../kit/ChoiceRow'
import { formatLongDate } from '../../kit/dates'
import { DialogHead } from '../../kit/DialogHead'
import { Modal } from '../../kit/Modal'
import { KIT_BTN, KIT_BTN2, KIT_SMALL } from '../../kit/tokens'
import type { SessionLineageExplorerResponse } from '../../types/api-generated'
import { refOf, type EditRequest } from './lineageIndex'
import { startsInWinter } from './moreItems'
import { useLiveSession } from './useLiveSession'

export interface WinterSeasonDialogProps {
  readonly data: Pick<SessionLineageExplorerResponse, 'sessions'>
  /** The session to move. The dialog closes when the data no longer has it. */
  readonly id: string
  readonly saving: boolean
  /** Sent after `onClose`, so what it asks next is not under this dialog. */
  readonly onEdit: (request: EditRequest) => Promise<void>
  readonly onClose: () => void
}

export function WinterSeasonDialog({ data, id, saving, onEdit, onClose }: WinterSeasonDialogProps) {
  const titleId = useId()
  const [picked, setPicked] = useState<number | null>(null)
  const s = useLiveSession(data.sessions, id, onClose)
  if (!s) return null

  const { year, season } = s
  const choice = picked ?? season
  const winter =
    startsInWinter(s) && s.start_date
      ? `It starts ${formatLongDate(s.start_date)}: the ${year - 1}–${String(year).slice(2)} winter. `
      : ''
  const choices = [
    {
      to: year - 1,
      title: `${year - 1}, the winter before`,
      detail: `${winter}Its numbers pair with ${year - 2} and ${year}.`,
    },
    {
      to: year,
      title: `${year}, where CampMinder filed it`,
      detail: 'No shift: it sits in the season it is filed under.',
    },
  ]
  const send = () => {
    onClose()
    // The season it is filed in is no setting at all: null takes the setting off.
    void onEdit({
      action: 'set_season',
      ...refOf(s.id),
      lineage_season: choice === year ? null : choice,
    })
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      noPadding
      maxWidthClassName="max-w-[500px]"
      closeAlign="top"
      ariaLabelledBy={titleId}
      header={
        <DialogHead
          titleId={titleId}
          title="Which season does it count toward?"
          icon={CalendarArrowUp}
          tone="note"
        >
          <b className="text-foreground">{s.name}</b>
          {` is filed under ${year} in CampMinder. A January or February retreat belongs to the winter before, so its lineage can count it a season earlier. Only the winter retreat uses this.`}
        </DialogHead>
      }
      footer={
        <div className="border-border mx-5 mt-[18px] flex items-center gap-2 border-t pt-3 pb-[18px]">
          <span className={`${KIT_SMALL} mr-auto`}>
            Offered on a January or February start, or where it is already set.
          </span>
          <button type="button" className={KIT_BTN2} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={KIT_BTN}
            disabled={saving || choice === season}
            onClick={send}
          >
            {`Count it toward ${choice}`}
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-1.5 px-5 pt-3.5">
        {choices.map(({ to, title, detail }) => (
          <ChoiceRow
            key={to}
            name={titleId}
            title={title}
            detail={detail}
            tag={to === season ? 'now' : undefined}
            checked={to === choice}
            onPick={() => setPicked(to)}
          />
        ))}
      </div>
    </Modal>
  )
}
