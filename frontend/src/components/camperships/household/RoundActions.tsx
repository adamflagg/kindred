import { TickCheck } from '../../../kit/Tick'
import { useState } from 'react'

import {
  useAidRound3Decision,
  useAidTickAccepted,
  useAidTickPosted,
  useAidUndoPosted,
} from '../../../hooks/camperships/useAidWrites'
import { AidWriteError } from '../../../services/camperships/aidApi'
import type { ApiAidHouseholdRequest } from '../../../types/api-types'
import { formatShortDate } from '../../../kit/dates'
import { formatExactMoney, formatMoney } from '../../../kit/money'
import { cancelled } from '../requests/ticks'
import { LOADED_LOCKS } from './cardEdits'
import type { RoundLine } from './householdModel'
import { HH_AMBER_NOTE as AMBER_NOTE, HH_NOTE as MUTED } from '../../../kit/kitStyles'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'
import { ReasonForm } from './ReasonForm'

/**
 * B22 (ruled 10-04 late): since D162 the overnight tick never re-marks a round unmarked by hand, so
 * the undo says where the round goes instead (the server's UNTICKED_LABELS "undone").
 */
const UNDO_WARNING =
  'The overnight sync won\'t mark it posted again: it will show in Not reconciled as "Unmarked by hand".'

const asRound = (n: number): 1 | 2 | 3 | null => (n === 1 || n === 2 || n === 3 ? n : null)
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Couldn't save")

/**
 * What the undo form says first (B22, owner sitting B: no "a posted amount stands" sentence). The
 * 2026-10-05 call that also dropped "Undoing returns Round N to today's $X" was reversed by the owner
 * on 2026-12-06 (OD-27): the line is back, under the hint, with the figure the server names.
 */
const UNDO_HINT = 'For a box checked by mistake.'

/**
 * A refusal in a decision-panel cell. The cells are `whitespace-nowrap`, so a long server sentence
 * would push the whole table past its card (35px at 1100): it wraps here, at a capped width.
 */
const REFUSAL_NOTE = `${AMBER_NOTE} max-w-xs whitespace-normal`

/** Which round's Undo Posted is open, held by the page that draws its form (as `DecisionControl`). */
export interface UndoControl {
  readonly open: boolean
  readonly set: (open: boolean) => void
}

/**
 * The reason Undo Posted needs. The page draws it as a full-width row under the round's line: the
 * Checklist cell sizes to its content, so a form in it opened 187px wide at every width.
 */
export function RoundUndoForm({
  request,
  line,
  year,
  onDone,
}: {
  request: ApiAidHouseholdRequest
  line: RoundLine
  year: number
  onDone: () => void
}) {
  const undo = useAidUndoPosted()
  const round = asRound(line.round)
  if (round === null) return null
  return (
    <ReasonForm
      head={`Undoing Posted · Round ${String(line.round)}`}
      hint={
        <>
          <span className="block">{UNDO_HINT}</span>
          {line.undoTo !== null && (
            <span className="block">{`Undoing returns Round ${String(line.round)} to today's ${formatMoney(line.undoTo)}.`}</span>
          )}
          <span className="block">{UNDO_WARNING}</span>
        </>
      }
      label="Why undo Posted"
      submitLabel="Undo Posted"
      onSubmit={(reason) =>
        undo
          .mutateAsync({ year, body: { request_id: request.row.request_id, round, reason } })
          .then(onDone)
      }
      onCancel={onDone}
    />
  )
}

/**
 * A round's checklist on the household page (§5.2, §6.3; D47, D51; Decision 22). Posted is ticked by
 * "Mark Posted" (the next action); here its box unticks, with the reason the undo needs. Accepted
 * ticks a posted round or a C1 round (`cm_pending`, as the grid's `acceptedTarget` offers it), never
 * a reversed one.
 */
export function RoundChecklist({
  request,
  line,
  year,
  editing = false,
  undo: undoControl,
}: {
  request: ApiAidHouseholdRequest
  line: RoundLine
  year: number
  /** This card has a money editor open: the round's writes wait for it (the tick would lock its figure). */
  editing?: boolean | undefined
  /**
   * The page owns whether Undo Posted is open and draws its form (`RoundUndoForm`) as a full-width
   * row under the round's line. Without it the form opens in place, here.
   */
  undo?: UndoControl | undefined
}) {
  const accept = useAidTickAccepted()
  const [localUndoing, setLocalUndoing] = useState(false)
  const undoing = undoControl ? undoControl.open : localUndoing
  const setUndoing = undoControl ? undoControl.set : setLocalUndoing
  const [error, setError] = useState<string | null>(null)
  const round = asRound(line.round)
  const requestId = request.row.request_id
  if (round === null) return null
  // A round loaded from past records is read-only: the server refuses both boxes, either way (LOADED).
  const loaded = request.row.rounds.some(
    (r) => r.round === round && LOADED_LOCKS.includes(r.lock_source ?? '')
  )
  const noAcceptOnReversed = line.clawedBack && !line.accepted
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
        <TickCheck
          label="Posted"
          aside={line.posted && line.postedOn ? formatShortDate(line.postedOn) : null}
          checked={line.posted}
          disabled={!line.posted || editing || loaded}
          onChange={() => setUndoing(true)}
        />
        <TickCheck
          label="Accepted"
          checked={line.accepted}
          // The server refuses checking Accepted on any cancellation (#3023), never unchecking it. A
          // reversed round is the same: the grid never offers it (ticks.ts), unticking stays open.
          disabled={
            !(line.posted || line.cmPending) ||
            accept.isPending ||
            editing ||
            loaded ||
            ((cancelled(request.row) || line.clawedBack) && !line.accepted)
          }
          onChange={(checked) => {
            setError(null)
            accept.mutate(
              {
                year,
                body: {
                  rows: [{ request_id: requestId, round }],
                  accepted: checked,
                },
              },
              { onError: (caught) => setError(messageOf(caught)) }
            )
          }}
        />
        {noAcceptOnReversed && <span className={MUTED}>Reversed: nothing to accept</span>}
      </div>
      {undoing && !undoControl && (
        <RoundUndoForm request={request} line={line} year={year} onDone={() => setUndoing(false)} />
      )}
      {error !== null && <span className={REFUSAL_NOTE}>{error}</span>}
    </div>
  )
}

export type DecisionKind = 'approve' | 'refuse'

/** Which Round 3 decision is open, held by the page that draws its form. */
export interface DecisionControl {
  readonly open: DecisionKind | null
  readonly set: (kind: DecisionKind | null) => void
}

/**
 * Finance's decision on a Round 3 waiting on it: a note for the approval, a reason for the refusal
 * (Rev 3 wording: "Say why you're refusing").
 */
export function RoundDecisionForm({
  request,
  line,
  kind,
  onDone,
}: {
  request: ApiAidHouseholdRequest
  line: RoundLine
  kind: DecisionKind
  onDone: () => void
}) {
  const decide = useAidRound3Decision()
  const approve = kind === 'approve'
  const requestId = request.row.request_id
  // The decision names the pending amount finance was shown, so a re-key since is refused (409) rather
  // than decided unseen. The amount is taken when the form opens and held: a refresh while it is open
  // moves neither the head nor the send (the server refuses the old amount instead). Only this form's
  // own 409 moves it, to the amount that 409 names, so the head changes together with the refusal
  // beside it and the next Enter decides an amount finance has been shown (as Mark Posted's offer).
  const [shown, setShown] = useState(line.pending)
  if (shown === null) return null // only a pending Round 3 draws this form
  return (
    <ReasonForm
      head={`${approve ? 'Approving' : 'Refusing'} Round ${String(line.round)} · ${formatMoney(shown)}`}
      label={approve ? 'Approval note' : 'Why refuse'}
      submitLabel={approve ? 'Approve' : 'Refuse'}
      requiredWords={approve ? undefined : "Say why you're refusing"}
      onSubmit={(note) =>
        decide
          .mutateAsync({ requestId, body: { approve, amount: shown, note } })
          .then(onDone, (caught: unknown) => {
            if (caught instanceof AidWriteError && caught.status === 409) {
              const moved = caught.rows.find(
                (r) => r.request_id === requestId && r.round === line.round
              )
              if (moved?.decided_now != null) setShown(moved.decided_now)
            }
            throw caught
          })
      }
      onCancel={onDone}
    />
  )
}

/**
 * A round's next action (decision-panel.html; D51, D79; Decision 22): "Mark Posted · locks $X" once
 * the award is entered in CampMinder (the label is the confirmation); finance's decision on a Round 3
 * waiting on it, with a note.
 */
export function RoundNextAction({
  request,
  line,
  year,
  canApprove,
  editing = false,
  decision,
}: {
  request: ApiAidHouseholdRequest
  line: RoundLine
  year: number
  canApprove: boolean
  /** This card has a money editor open: Mark Posted and the decision wait for it. */
  editing?: boolean | undefined
  /**
   * Conformance #g6-decide (owner Rev 3, 10-10): the page owns which decision is open and draws its
   * form (`RoundDecisionForm`) as a full-width row under the Round 3 line; this cell then shows only
   * the Approve… / Refuse… pair. Without it the form opens in place, here.
   */
  decision?: DecisionControl | undefined
}) {
  const posted = useAidTickPosted()
  const [localDeciding, setLocalDeciding] = useState<DecisionKind | null>(null)
  const deciding = decision ? decision.open : localDeciding
  const setDeciding = decision ? decision.set : setLocalDeciding
  const [error, setError] = useState<string | null>(null)
  // A withheld round's decided_now is what the tick WOULD lock, so refreshing and ticking again can
  // only be refused again: a 409 that names a different amount offers it (#2981).
  const [offer, setOffer] = useState<number | null>(null)
  const round = asRound(line.round)
  const requestId = request.row.request_id
  // A refusal belongs to the line it was made on: a changed status or decided amount clears it.
  // Reset during render (React's documented pattern), not in an effect: no extra render pass.
  const lineKey = `${line.status}:${String(line.decided)}`
  const [seenKey, setSeenKey] = useState(lineKey)
  if (seenKey !== lineKey) {
    setSeenKey(lineKey)
    setError(null)
    setOffer(null)
  }

  // B35 (owner ruling 10-05): any cancellation stops the round's money writes. A Kindred one says to
  // reopen first; CampMinder's has no Reopen here, so it says only where it was cancelled.
  const by = request.row.cancellation?.by ?? null
  const cancelledWords =
    by === null
      ? null
      : by === 'kindred'
        ? 'Cancelled in the dashboard: reopen it first'
        : 'Cancelled in CampMinder'
  if (line.status === 'needs_offer' && line.decided !== null && round !== null) {
    const amount = line.decided
    // D162 keeps the hand tick here, so an ordinary needs-offer round shows it. It hides where a
    // tick is already on its way (C1/V1: `cm_pending`, shown as the grid does) or where the server
    // says a hand tick is no answer (`unticked[]` for this round with `mark_posted` false).
    const thisRound = request.row.rounds.find((r) => r.round === line.round)
    if (thisRound?.cm_pending === true) return null
    if ((request.row.unticked ?? []).some((u) => u.round === line.round && !u.mark_posted)) {
      return null
    }
    // The server posts rounds in order: a later round waits on the first one not yet posted.
    const blocking = request.row.rounds
      .filter((r) => r.round < line.round && r.status !== 'posted')
      .sort((a, b) => a.round - b.round)[0]
    if (blocking !== undefined) {
      return <span className={MUTED}>{`after Round ${String(blocking.round)} is posted`}</span>
    }
    if (cancelledWords !== null) return <span className={MUTED}>{cancelledWords}</span>
    if (editing) return <span className={MUTED}>save or close the edit first</span>
    const send = (at: number) => {
      setError(null)
      setOffer(null)
      posted.mutate(
        { year, body: { rows: [{ request_id: requestId, round, amount: at }] } },
        {
          onError: (caught) => {
            setError(messageOf(caught))
            if (caught instanceof AidWriteError && caught.status === 409) {
              const moved = caught.rows.find((r) => r.request_id === requestId && r.round === round)
              if (moved?.decided_now != null && moved.decided_now !== at)
                setOffer(moved.decided_now)
            }
          },
        }
      )
    }
    return (
      <div className="flex flex-col items-start gap-1">
        <button
          type="button"
          className={BUTTON_LOOK.hhButtonPrimary}
          disabled={posted.isPending}
          onClick={() => send(amount)}
        >
          {/* #2996: the label is the confirmation, so it names what the tick locks, the whole decided amount. */}
          {`Mark Posted · locks ${formatExactMoney(amount)}`}
        </button>
        {error !== null && <span className={REFUSAL_NOTE}>{error}</span>}
        {offer !== null && (
          <button
            type="button"
            className={BUTTON_LOOK.hhButton}
            disabled={posted.isPending}
            onClick={() => send(offer)}
          >
            {`Mark Posted at ${formatExactMoney(offer)}`}
          </button>
        )}
      </div>
    )
  }
  if (line.status === 'pending_approval' && canApprove) {
    if (cancelledWords !== null) return <span className={MUTED}>{cancelledWords}</span>
    if (editing) return <span className={MUTED}>save or close the edit first</span>
    if (deciding === null) {
      return (
        <div className="flex gap-2">
          <button
            type="button"
            className={BUTTON_LOOK.hhButtonPrimary}
            onClick={() => setDeciding('approve')}
          >
            Approve…
          </button>
          <button
            type="button"
            className={BUTTON_LOOK.hhButton}
            onClick={() => setDeciding('refuse')}
          >
            Refuse…
          </button>
        </div>
      )
    }
    if (decision) return null
    return (
      <RoundDecisionForm
        request={request}
        line={line}
        kind={deciding}
        onDone={() => setDeciding(null)}
      />
    )
  }
  if (line.status === 'pending_approval') {
    return <span className={MUTED}>Pending finance approval</span>
  }
  return null
}

/**
 * A late match's own line (a match recorded after Round 1 posted): "Mark Posted · locks $500" once it is entered in
 * CampMinder, then "Undo Posted · match". CampMinder already holding it reads on the line and offers nothing: tonight's
 * tick posts it. Round 1's own tick and Accepted stand either way.
 */
export function LateMatchAction({
  request,
  line,
  year,
  editing = false,
  undo,
}: {
  request: ApiAidHouseholdRequest
  line: RoundLine
  year: number
  /** This card has a money editor open: the tick waits for it. */
  editing?: boolean | undefined
  undo: UndoControl
}) {
  const posted = useAidTickPosted()
  const [error, setError] = useState<string | null>(null)
  const late = line.lateMatch
  if (late === null || line.round !== 1) return null
  const by = request.row.cancellation?.by ?? null
  if (late.state === 'pending') return null
  // The late match waits with its own reason where the server says a hand tick is no answer (money to place).
  if (
    late.state === 'needs_offer' &&
    (request.row.unticked ?? []).some((u) => u.round === 1 && u.match === true && !u.mark_posted)
  ) {
    return null
  }
  if (late.state === 'posted') {
    return (
      <button type="button" className={BUTTON_LOOK.hhButton} onClick={() => undo.set(true)}>
        Undo Posted · match
      </button>
    )
  }
  if (by !== null) {
    return (
      <span className={MUTED}>
        {by === 'kindred'
          ? 'Cancelled in the dashboard: reopen it first'
          : 'Cancelled in CampMinder'}
      </span>
    )
  }
  if (editing) return <span className={MUTED}>save or close the edit first</span>
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        className={BUTTON_LOOK.hhButtonPrimary}
        disabled={posted.isPending}
        onClick={() => {
          setError(null)
          posted.mutate(
            {
              year,
              body: {
                rows: [
                  {
                    request_id: request.row.request_id,
                    round: 1,
                    amount: late.amount,
                    match: true,
                  },
                ],
              },
            },
            { onError: (caught) => setError(messageOf(caught)) }
          )
        }}
      >
        {`Mark Posted · locks ${formatExactMoney(late.amount)}`}
      </button>
      {error !== null && <span className={REFUSAL_NOTE}>{error}</span>}
    </div>
  )
}

/** The reason a late match's Undo Posted needs: a full-width row under its line. */
export function LateMatchUndoForm({
  request,
  year,
  onDone,
}: {
  request: ApiAidHouseholdRequest
  year: number
  onDone: () => void
}) {
  const undo = useAidUndoPosted()
  return (
    <ReasonForm
      head="Undoing Posted · match"
      hint={<span className="block">For a box checked by mistake. Round 1 stays posted.</span>}
      label="Why undo Posted"
      submitLabel="Undo Posted"
      onSubmit={(reason) =>
        undo
          .mutateAsync({
            year,
            body: { request_id: request.row.request_id, round: 1, reason, match: true },
          })
          .then(onDone)
      }
      onCancel={onDone}
    />
  )
}
