import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'

import { useAidReviewAddition } from '../../../hooks/camperships/useAidIntakeWrites'
import { useAidCorrection } from '../../../hooks/camperships/useAidWrites'
import type { AidView } from '../common/asOf'
import {
  KIT_AMBER_NOTE,
  KIT_BTN,
  KIT_BTN2,
  KIT_FIELD,
  KIT_LINK_SM,
  KIT_POPEN_META,
} from '../../../kit/kitType'
import { parseMoneyInput } from '../common/editor'
import { EditorActions, EditorField, EditorForm, EditorGrid } from '../../../kit/EditorLayout'
import { formatMoney } from '../../../kit/money'
import type { BecameOut, FormIntakeRowOut } from './intakeTypes'
import {
  addedByWords,
  camperLabel,
  campDayOf,
  fullName,
  householdHref,
  INTAKE_WORDS,
  tinyName,
  wordsOr,
  type SessionIndex,
} from './intakeModel'
import { OPEN_HOUSEHOLD } from './sessionsAndTodo'

const KEYS = 'Enter saves · Esc cancels'

/** 'check': Check Request… (Looks Right, Correct…); 'update': Update Amount… (Correct… opened); 'view': a plain chip. */
export type CheckMode = 'check' | 'update' | 'view'

/** The rule-made request still waiting for Mark Reviewed: Looks Right and a correction both stamp it. */
const reviewable = (b: BecameOut): boolean =>
  b.origin === 'registration_ask' &&
  (b.addition_id ?? '') !== '' &&
  (b.reviewed !== true || b.ask_changed?.reviewed === false)

function whereFrom(b: BecameOut): string {
  if (b.origin === 'registration_ask')
    return `From the ${formatMoney(b.ask)} entered at registration.`
  if (b.origin === 'added') return `${addedByWords(b, INTAKE_WORDS)}.`
  return 'From the aid form.'
}

/**
 * Form intake B4 (owner 2026-12-08): the request opened in place under its row. Check Request… shows it with Looks
 * Right (Mark Reviewed, under its plain name) and Correct…; Update Amount… is Correct… opened directly on the family's
 * new amount. A correction on a rule-made request waiting for review stamps the review in the same write
 * (`review_addition_id`), so saving takes the row off Needs a look. The kit's white card, on the row's cream.
 */
export function CheckRequestEditor({
  row,
  request,
  names,
  view,
  mode,
  onSaved,
  onCancel,
}: {
  row: FormIntakeRowOut
  request: BecameOut
  names: SessionIndex
  view: AidView
  mode: CheckMode
  /** The toolbar status words after a save; the page keeps the row in view. */
  onSaved: (words: string) => void
  onCancel: () => void
}) {
  const review = useAidReviewAddition()
  const correct = useAidCorrection()
  const change = request.ask_changed && !request.ask_changed.reviewed ? request.ask_changed : null
  // Ruling 7: the request's amount now, a correction included.
  const current = request.ask_changed?.request_ask ?? request.current_ask ?? request.ask
  const [editing, setEditing] = useState(mode === 'update')
  const [amount, setAmount] = useState(String(change?.amount ?? current))
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)
  const amountId = useId()
  const reasonId = useId()
  const box = useRef<HTMLFormElement>(null)
  // The form takes focus as it opens (and on Correct…), on the figure to change, so Esc is heard.
  useEffect(() => {
    const field = box.current?.querySelector<HTMLInputElement>('input')
    if (field) {
      field.focus()
      field.select()
    } else box.current?.querySelector<HTMLButtonElement>('button')?.focus()
  }, [editing])

  const who = camperLabel(row)
  const tiny = tinyName(request.session_cm_id, names)
  const stamps = reviewable(request)
  const busy = review.isPending || correct.isPending
  const parsed = parseMoneyInput(amount)
  const first = row.person_cm_id === 0 ? 'the family' : wordsOr(row.camper_name, '').split(' ')[0]

  const run = async (write: () => Promise<string>) => {
    if (inFlight.current) return
    inFlight.current = true
    setError(null)
    try {
      onSaved(await write())
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't save")
    } finally {
      inFlight.current = false
    }
  }

  const looksRight = () =>
    run(() =>
      review
        .mutateAsync({ year: view.year, additionId: request.addition_id ?? '' })
        .then(
          () => `✓ Looks right: ${who}'s ${tiny} request from the amount entered at registration`
        )
    )

  const save = () => {
    if (parsed.kind !== 'ok') {
      setError(parsed.kind === 'empty' ? 'Enter the amount' : parsed.reason)
      return
    }
    const value = parsed.amount
    void run(() =>
      correct
        .mutateAsync({
          year: view.year,
          householdCmId: row.household_cm_id,
          body: {
            field: 'ask',
            new_value: String(value),
            reason: reason.trim(),
            request_id: request.request_id,
            ...(stamps ? { review_addition_id: request.addition_id ?? '' } : {}),
          },
        })
        .then(() => `✓ Updated: ${who}'s ${tiny} request is now ${formatMoney(value)}`)
    )
  }

  const title = editing
    ? `Update Amount · ${who} · ${tiny}`
    : mode === 'view'
      ? `Request · ${who} · ${tiny}`
      : `Check Request · ${who} · ${tiny}`
  const saves =
    parsed.kind === 'ok'
      ? `Saving makes the request ${formatMoney(parsed.amount)}${stamps ? ` and takes ${first}'s row off Needs a look` : ''}.`
      : null
  const household =
    row.household_cm_id > 0 ? (
      <Link to={householdHref(view, row.household_cm_id)} className={KIT_LINK_SM}>
        {OPEN_HOUSEHOLD}
      </Link>
    ) : null

  return (
    <form
      ref={box}
      data-aid-editor=""
      className="mt-2 max-w-[1100px]"
      onSubmit={(event) => {
        event.preventDefault()
        if (editing) save()
        else if (mode === 'check' && stamps) void looksRight()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault()
          if (!inFlight.current) onCancel()
        }
      }}
    >
      <EditorForm
        heading="phead"
        title={title}
        actions={
          <EditorActions>
            {editing ? (
              <button type="submit" className={KIT_BTN} disabled={busy}>
                Save
              </button>
            ) : (
              <>
                {mode === 'check' && stamps && (
                  <button
                    type="submit"
                    className={KIT_BTN}
                    disabled={busy}
                    title="The request is right as it is: it leaves Needs a look"
                  >
                    Looks Right
                  </button>
                )}
                <button
                  type="button"
                  className={mode === 'check' && stamps ? KIT_BTN2 : KIT_BTN}
                  disabled={busy}
                  onClick={() => {
                    setError(null)
                    setEditing(true)
                  }}
                >
                  Correct…
                </button>
              </>
            )}
            <button type="button" className={KIT_BTN2} onClick={onCancel} disabled={busy}>
              Cancel
            </button>
            {error !== null && (
              <span className={`${KIT_AMBER_NOTE} min-w-0 truncate`} title={error}>
                {error}
              </span>
            )}
            {editing && saves !== null && error === null && (
              <span className={`${KIT_POPEN_META} min-w-0 truncate`} title={saves}>
                {saves}
              </span>
            )}
            <span className={`${KIT_POPEN_META} ml-auto`}>{editing ? KEYS : household}</span>
          </EditorActions>
        }
      >
        {editing ? (
          <>
            {change !== null && (
              <p className="mb-1.5">
                {`The family changed the amount they entered at registration from ${formatMoney(change.made_at)} to ${formatMoney(change.amount)} on ${campDayOf(change.changed_on)}.`}
              </p>
            )}
            <EditorGrid>
              <EditorField label="Amount" htmlFor={amountId}>
                <span className="flex min-w-0 items-center gap-2">
                  <input
                    id={amountId}
                    aria-label="Amount"
                    inputMode="decimal"
                    className={`${KIT_FIELD} w-24 text-right tabular-nums`}
                    value={amount}
                    onChange={(event) => {
                      setAmount(event.target.value)
                      setError(null)
                    }}
                  />
                  <span className={KIT_POPEN_META}>{`was ${formatMoney(current)}`}</span>
                </span>
              </EditorField>
              <EditorField label="Reason (optional)" htmlFor={reasonId} wide>
                <input
                  id={reasonId}
                  aria-label="Reason"
                  type="text"
                  maxLength={2000}
                  className={`${KIT_FIELD} w-full`}
                  placeholder="e.g. the family changed it in CampMinder"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </EditorField>
            </EditorGrid>
          </>
        ) : (
          <div className="flex flex-col gap-0.5">
            <span className="font-semibold">{`${fullName(request.session_cm_id, names)} · ${formatMoney(current)}`}</span>
            <span className={KIT_POPEN_META}>{whereFrom(request)}</span>
          </div>
        )}
      </EditorForm>
    </form>
  )
}
