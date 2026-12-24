import { useState, type ReactNode } from 'react'

import { useAidHoldRelease, useAidManualHold } from '../../../hooks/camperships/useAidWrites'
import type { ApiAidHouseholdRequest } from '../../../types/api-types'
import { campDay, formatShortDate } from '../../../kit/dates'
import { codeWords } from '../requests/attention'
import { isLiveRequest } from '../requests/gridEditor'
import { cardEdits } from './cardEdits'
import { camperOf, joinNames } from './householdModel'
import { fixLink, fixWords, UNRELEASABLE_CODES } from './holds'
import { whoWords } from './historyWords'
import { KIT_BTN2, KIT_LINK_INLINE } from '../../../kit/tokens'
import { HH_HOLD_ACTIONS, HH_NOTE_WHOLE } from './householdStyles'
import { ReasonForm } from './ReasonForm'

const NO_NAMES: ReadonlyMap<string, string> = new Map()

/**
 * A hold banner's actions (§6.3 item 3; main spec §10.5; Decision 25): the fix for a hold that
 * clears by fixing its cause, "Release…" with a note for the rest, and "Lift…" for the manual hold.
 * On a revived duplicate's hold the release reads "Keep This Request…" (item 4c), with `after` beside it.
 */
export function HoldActions({
  request,
  code,
  after,
}: {
  request: ApiAidHouseholdRequest
  code: string
  /** After the release: a revived duplicate's link to the withdrawn request (item 4c). */
  after?: ReactNode
}) {
  const release = useAidHoldRelease()
  const manual = useAidManualHold()
  const [open, setOpen] = useState(false)
  const requestId = request.row.request_id
  const close = () => setOpen(false)
  const link = fixLink(code, requestId)
  // B26: the award is edited in the card's own money editors; with none offered, the words alone.
  const fix = code === 'award_above_cost' && cardEdits(request.row).length === 0 ? null : link
  const words = fixWords(code)
  // The server's own severity: only a hold stops the award, so only a hold has anything to release.
  const live = isLiveRequest(request.row)
  const releasable =
    live &&
    !UNRELEASABLE_CODES.has(code) &&
    request.row.holds.some((hold) => hold.code === code && hold.severity === 'hold')

  // Item 4c (owner ruling 10-05): releasing a revived duplicate's hold keeps the request, and its
  // button and box say so (main's ruling 10-05). The write is the same release either way.
  const keeps = code === 'duplicate_survivor_withdrawn'

  if (open) {
    return code === 'manual_hold' ? (
      <ReasonForm
        head="Lifting the hold"
        label="Why lift the hold"
        submitLabel="Lift the Hold"
        onSubmit={(note) =>
          manual.mutateAsync({ requestId, body: { held: false, note } }).then(close)
        }
        onCancel={close}
      />
    ) : (
      <ReasonForm
        {...(keeps
          ? { head: 'Keeping this request', label: 'Reason', submitLabel: 'Keep This Request' }
          : { head: 'Releasing the hold', label: 'Release note', submitLabel: 'Release the Hold' })}
        onSubmit={(note) =>
          release.mutateAsync({ requestId, body: { code, released: true, note } }).then(close)
        }
        onCancel={close}
      />
    )
  }
  return (
    <div className={HH_HOLD_ACTIONS}>
      {words !== null && <span className={HH_NOTE_WHOLE}>{words}</span>}
      {fix !== null && (
        <a href={fix.href} className={`${KIT_LINK_INLINE} cursor-pointer whitespace-nowrap`}>
          {fix.label}
        </a>
      )}
      {live && code === 'manual_hold' && (
        <button type="button" className={KIT_BTN2} onClick={() => setOpen(true)}>
          Lift…
        </button>
      )}
      {releasable && (
        <button type="button" className={KIT_BTN2} onClick={() => setOpen(true)}>
          {keeps ? 'Keep This Request…' : 'Release…'}
        </button>
      )}
      {after}
    </div>
  )
}

const FORMS_HOLD = 'household_answer_conflict'

/**
 * A partial release in words, counted in requests because one camper at two sessions is two requests
 * with one name ("Released 1 of 2 requests; not for Ben Reyes: …"; "Not released for Ada Reyes and
 * Ben Reyes: …"), with the first refusal's reason.
 */
function releaseFailureWords(done: number, failed: readonly string[], why: string) {
  const names = joinNames([...new Set(failed)])
  return done === 0
    ? `Not released for ${names}: ${why}`
    : `Released ${String(done)} of ${String(done + failed.length)} requests; not for ${names}: ${why}`
}

/**
 * The forms-disagree banner's actions (NOD-FD-1 = B, owner 12-08). It links down to the strip, the
 * one place a form is chosen (owner feedback on #3387), and draws no form buttons of its own. While
 * an income answer is open nothing can be released (the income hold clears only when income is
 * settled), so it says so and offers no Release…. Once income agrees, Release… releases the
 * forms-disagree hold on every request in the banner that holds it, with the one note.
 */
export function FormsHoldActions({
  requests,
  incomeOpen,
}: {
  requests: readonly ApiAidHouseholdRequest[]
  incomeOpen: boolean
}) {
  const release = useAidHoldRelease()
  const [open, setOpen] = useState(false)
  const link = fixLink(FORMS_HOLD, '')
  // The server's own severity: a note holds nothing, and a request no longer live refuses the write.
  const holding = requests.filter(
    (request) =>
      isLiveRequest(request.row) &&
      request.row.holds.some((hold) => hold.code === FORMS_HOLD && hold.severity === 'hold')
  )
  const releasable = !incomeOpen && holding.length > 0

  const releaseAll = async (note: string) => {
    let done = 0
    const failed: string[] = []
    let why = ''
    // One at a time, so a refusal names exactly who is still held; a retry finds only those left.
    for (const request of holding) {
      try {
        await release.mutateAsync({
          requestId: request.row.request_id,
          body: { code: FORMS_HOLD, released: true, note },
        })
        done += 1
      } catch (caught) {
        failed.push(camperOf(request))
        if (why === '') why = caught instanceof Error ? caught.message : "Couldn't save"
      }
    }
    if (failed.length > 0) throw new Error(releaseFailureWords(done, failed, why))
    setOpen(false)
  }

  // Open stays open once clicked: each write refetches the page, and a refusal must stay on screen
  // even when the refetch leaves nothing to release. Back closes it.
  if (open) {
    return (
      <ReasonForm
        head="Releasing the hold"
        label="Release note"
        submitLabel="Release the Hold"
        hint={
          holding.length > 1
            ? `Releases the hold on all ${String(holding.length)} requests.`
            : undefined
        }
        onSubmit={releaseAll}
        onCancel={() => setOpen(false)}
      />
    )
  }
  return (
    <div className={HH_HOLD_ACTIONS}>
      {incomeOpen && (
        <span className={HH_NOTE_WHOLE}>Income must be settled before the hold clears</span>
      )}
      {link !== null && (
        <a href={link.href} className={`${KIT_LINK_INLINE} cursor-pointer whitespace-nowrap`}>
          {link.label}
        </a>
      )}
      {releasable && (
        <button type="button" className={KIT_BTN2} onClick={() => setOpen(true)}>
          Release…
        </button>
      )}
    </div>
  )
}

/**
 * Holds released on this request, with who and when, each able to go back on with a note. `names` is
 * the History tab's sign-in → first-name map (`staffNames(page)`); a sign-in it lacks reads as its
 * email's first word, never as the email.
 */
export function ReleasedHolds({
  request,
  names = NO_NAMES,
}: {
  request: ApiAidHouseholdRequest
  names?: ReadonlyMap<string, string> | undefined
}) {
  const release = useAidHoldRelease()
  const [putting, setPutting] = useState<string | null>(null)
  const requestId = request.row.request_id
  // The server refuses a hold change on a withdrawn or duplicate request: no button to put one back.
  const live = isLiveRequest(request.row)
  if (request.row.released_holds.length === 0) return null
  return (
    <div className="basis-full space-y-1 text-[12.5px]">
      {request.row.released_holds.map((held) => (
        <div key={held.code} className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">
            {`${codeWords(held.code)} released ${formatShortDate(campDay(held.released_at))} by ${whoWords(held.released_by, names)}: ${held.note}`}
          </span>
          {putting === held.code ? (
            // The row is a flex-wrap line: basis-full gives the form a line of its own, not a strip.
            <div className="basis-full">
              <ReasonForm
                head="Putting the hold back"
                label="Why put it back"
                submitLabel="Put the Hold Back"
                onSubmit={(note) =>
                  release
                    .mutateAsync({ requestId, body: { code: held.code, released: false, note } })
                    .then(() => setPutting(null))
                }
                onCancel={() => setPutting(null)}
              />
            </div>
          ) : (
            live && (
              <button
                type="button"
                className={`${KIT_LINK_INLINE} cursor-pointer whitespace-nowrap`}
                onClick={() => setPutting(held.code)}
              >
                Put Back…
              </button>
            )
          )}
        </div>
      ))}
    </div>
  )
}
