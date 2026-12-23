/**
 * The Roster tab's Requests cell (kindred#2532, owner's pick 2026-12-23): the
 * board card's own request marks in the board's order, the staff note's icon,
 * then one cut line of what the party wrote, whole on hover. Everything else a
 * family wrote is in the side panel, one click away.
 */
import { Tooltip } from '../../kit/Tooltip'
import type { RosterPartyRow } from '../../types/lodging'
import { MarkRuns } from './MarkRun'
import { DeclinedShareChip, RequestMarks } from './PartyMarks'
import { requestWords, staffNoteRuns } from './rosterRequests'

export interface RosterRequestCellProps {
  party: RosterPartyRow
  sessionType?: string | undefined
  /** Whether another party is in the same room, by the board's own rule. */
  sharesCabin: boolean
}

export function RosterRequestCell({ party, sessionType, sharesCabin }: RosterRequestCellProps) {
  const words = requestWords(party, sessionType)
  return (
    <div className="flex flex-col items-start gap-1.5">
      <div className="flex flex-wrap items-center gap-1 empty:hidden">
        <RequestMarks party={party} sessionType={sessionType} still />
        <MarkRuns runs={staffNoteRuns(party)} />
      </div>
      {words !== '' && (
        <Tooltip
          content={words}
          data-testid="request-words"
          className="text-foreground/85 block max-w-full truncate pr-2 text-left text-[13px] italic"
        >
          {words}
        </Tooltip>
      )}
      <DeclinedShareChip party={party} sharedSlot={sharesCabin} />
    </div>
  )
}
