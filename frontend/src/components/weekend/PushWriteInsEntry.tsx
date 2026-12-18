/**
 * The "Push write-ins" entry point (kindred#2477) — the button that opens the
 * scenario→live review, and the modal it opens.
 *
 * Rendered in the page header's action group, where summer's `SessionHeader`
 * puts its own actions.
 *
 * It lived in `WeekendStatsBar`'s `trailing` slot until 2026-09-02. That was
 * the answer to a narrower question asked on the first visual pass
 * (2026-08-24): a toolbar row of its own above the areas pushed the whole board
 * down for one button, and sitting beside the bar left the band's bottom rule
 * stopping short of it. Both objections were to the space AROUND the bar, and
 * neither applies to the header, which is a row that already exists. What
 * settled it was that the bar ran out of room — kindred#2686 struck the
 * staff-housing count on 2026-09-01 because the figures, the attribution chip
 * and these two controls were wrapping it to two lines.
 *
 * Present only where a push could ever apply — inside a scenario, held by a
 * `bunking.manage` user, on a real weekend — and ABSENT everywhere else.
 * `opacity-40` is the board's vocabulary for a refusal (CLAUDE.md §4); an
 * affordance with nothing behind it is not a refusal, so it does not render.
 * `sessionCmId > 0` carries the same reason `canPlace` does: a board under
 * test defaults it to 0, and the preview endpoint requires a positive id.
 *
 * ## The badge is the server's answer, not the board's own count
 *
 * It counts the rows a push would WRITE OR DELETE (`actionableRows`), not
 * the write-ins the board is carrying — owner ruling 2026-08-28. The two are
 * very different numbers on a weekend that has been pushed before: every
 * already-matching row used to inflate a badge staff read as work to do, and
 * the only way to disbelieve it was to open the modal and find four tiles
 * saying "Already matches: 12".
 *
 * Only the server can tell them apart. `/roster` replaces
 * `lodging_write_ins` with the scenario's draft rows for the duration of a
 * scenario, so a client inside one never reads the live board at all and has
 * nothing to diff against — hence `usePushPreview` here, sharing its cache
 * slot with the modal below rather than counting locally.
 *
 * ## Greyed, never disabled
 *
 * With nothing to push the button drops to `text-muted-foreground` and a
 * muted `0`, and stays clickable: the report is still worth reading, and a
 * dead button cannot say WHY there is nothing to do. An unknown count — the
 * preview still in flight, or failed — renders no badge and no grey, because
 * "we don't know yet" must not look like "nothing to do".
 */
import { Chip } from '../../kit/Chip'
import { Send } from 'lucide-react'
import { useState } from 'react'

import { usePushPreview } from '../../hooks/usePushPreview'
import { PushWriteInsModal } from './PushWriteInsModal'
import { actionableRows } from './pushCounts'
import { BUTTON_LOOK } from '../../kit/buttonLooks'

interface PushWriteInsEntryProps {
  year: number
  /** `0` is "no weekend selected" and hides the entry. */
  sessionCmId: number
  /** `''` is the CampMinder mirror — nothing to push, so nothing renders. */
  scenario: string
  canManage: boolean
  /** The weekend's `session_type`: an adult weekend marks Jotform-linked write-ins. */
  sessionType?: string | undefined
}

export function PushWriteInsEntry({
  year,
  sessionCmId,
  scenario,
  canManage,
  sessionType,
}: PushWriteInsEntryProps) {
  const [open, setOpen] = useState(false)
  const visible = scenario !== '' && canManage && sessionCmId > 0

  // Hooks run unconditionally; `enabled` is what stops a hidden entry from
  // asking the server anything.
  const preview = usePushPreview({ year, sessionCmId, scenario, enabled: visible })

  if (!visible) return null

  // `undefined` until a report lands — including after a failure, where the
  // modal is the place that explains itself.
  const count = preview.data === undefined ? undefined : actionableRows(preview.data.buildings)
  const nothingToPush = count === 0

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true)
        }}
        // Summer's header-action string exactly (`SessionHeader`'s Clear
        // button) rather than `btn-secondary`'s roomier `px-6 py-3` default, so
        // the two surfaces' buttons are the same size and shape. This is a step
        // narrower than the `px-4` it carried in the stats bar, which was
        // aligned to summer's nav-bar "Refresh Bunking" instead.
        className={`${
          nothingToPush ? BUTTON_LOOK.lodgeSecondaryIconMuted : BUTTON_LOOK.lodgeSecondaryIcon
        } flex-shrink-0`}
      >
        <Send className="h-4 w-4" />
        Push write-ins
        {count !== undefined && (
          <Chip
            shape="full-2x0.5-xs-sb+tnum"
            tone={
              nothingToPush ? 'muted.muted-foreground.nodark' : 'primary.primary-foreground.nodark'
            }
          >
            {count}
          </Chip>
        )}
      </button>
      <PushWriteInsModal
        year={year}
        sessionType={sessionType}
        sessionCmId={sessionCmId}
        scenario={scenario}
        isOpen={open}
        onClose={() => {
          setOpen(false)
        }}
      />
    </>
  )
}
