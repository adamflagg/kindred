/**
 * The Roster tab's Requests cell (kindred#2532, owner's pick 2026-12-23): the
 * board card's own request marks in the board's order, the staff note's icon,
 * then what the party wrote, cut at the cell's edge and whole on hover. A
 * family's two form notes get a labelled line each, so a row grows by one line
 * at most. Everything else a family wrote is in the side panel, one click away.
 */
import { Cut } from '../../kit/Cut'
import { KIT_NOTES } from '../../kit/tokens'
import { Tooltip } from '../../kit/Tooltip'
import type { RosterPartyRow } from '../../types/lodging'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import { MarkRuns } from './MarkRun'
import { DeclinedShareChip, RequestMarks } from './PartyMarks'
import { requestLines, staffNoteRuns } from './rosterRequests'

/** What a party wrote, in their voice. */
const WORDS = 'text-foreground/85 text-[13px] italic'

export interface RosterRequestCellProps {
  party: RosterPartyRow
  sessionType?: string | undefined
  /** Whether another party is in the same room, by the board's own rule. */
  sharesCabin: boolean
}

export function RosterRequestCell({ party, sessionType, sharesCabin }: RosterRequestCellProps) {
  const lines = requestLines(party, sessionType)
  return (
    <div className="flex flex-col items-start gap-1.5">
      <div className="flex flex-wrap items-center gap-1 empty:hidden">
        <RequestMarks party={party} sessionType={sessionType} still />
        <MarkRuns runs={staffNoteRuns(party)} />
      </div>
      {isAdultSessionType(sessionType)
        ? lines.map(({ text }) => (
            <Tooltip
              key={text}
              content={text}
              data-testid="request-words"
              className={`${WORDS} block max-w-full truncate pr-2 text-left`}
            >
              {text}
            </Tooltip>
          ))
        : lines.length > 0 && (
            <div className="grid max-w-full grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-1.5 pr-2">
              {lines.map(({ label, text }) => (
                <div key={`${label ?? ''} ${text}`} data-testid="request-line" className="contents">
                  {label !== undefined && (
                    <span data-testid="request-source" className={`${KIT_NOTES} whitespace-nowrap`}>
                      {label}
                    </span>
                  )}
                  <span
                    data-testid="request-words"
                    className={`min-w-0 ${WORDS} ${label === undefined ? 'col-span-2' : ''}`}
                  >
                    <Cut text={text} />
                  </span>
                </div>
              ))}
            </div>
          )}
      <DeclinedShareChip party={party} sharedSlot={sharesCabin} />
    </div>
  )
}
