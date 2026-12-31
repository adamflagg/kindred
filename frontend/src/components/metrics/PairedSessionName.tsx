import { Chip } from '../../kit/Chip'
import { detailSessionName } from '../../utils/sessionName'
import { unmatchedLabel, type PairedSessionRow } from '../../utils/sessionPairing'

/**
 * A session's name in Session Details on Cancellations and Waitlist: what it was called in the season it compares
 * with, when that differs, and the pill Overview's Session Details gives a session `year` does not offer. One that
 * runs at another length than the one picked says that instead.
 */
export function PairedSessionName({ row, year }: { row: PairedSessionRow<unknown>; year: number }) {
  return (
    <>
      {detailSessionName(row.session_name, year)}
      {row.offered && row.prior && row.prior.session_name !== row.session_name && (
        <span className="text-muted-foreground ml-1 text-xs">(was: {row.prior.session_name})</span>
      )}
      {!row.offered && (
        // The space lets a long name wrap before the pill, not inside "Session 7"
        <>
          {' '}
          <Chip shape="pill" tone="stone" className="ml-0.5">
            {unmatchedLabel(row.otherLength, year)}
          </Chip>
        </>
      )}
    </>
  )
}
