import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'

import { useAidCorrection } from '../../../hooks/camperships/useAidWrites'
import type { AidView } from '../view/asOf'
import {
  KIT_AMBER_NOTE,
  KIT_BTN,
  KIT_BTN2,
  KIT_FIELD,
  KIT_LINK_SM,
  KIT_POPEN_META,
} from '../../../kit/tokens'
import { parseMoneyInput } from '../editor/editor'
import { EditorActions, EditorField, EditorForm, EditorGrid } from '../../../kit/EditorLayout'
import { formatMoney, moneyApart } from '../../../kit/money'
import type { BecameOut, FormIntakeRowOut } from './intakeTypes'
import {
  camperLabel,
  fullName,
  householdHref,
  INTAKE_WORDS,
  originReason,
  tinyName,
  type SessionIndex,
} from './intakeModel'
import { OPEN_HOUSEHOLD } from './sessionsAndTodo'

const KEYS = 'Enter saves · Esc cancels'

const whereFrom = (b: BecameOut): string => {
  const reason = originReason(b, INTAKE_WORDS)
  return reason === '' ? 'From the aid form.' : reason
}

/**
 * Form intake B4 (owner 2026-12-08): a session chip's request opened in place under its row, to read, or to Correct… its
 * amount. The kit's white card, on the row's cream.
 */
export function RequestEditor({
  row,
  request,
  names,
  view,
  onSaved,
  onCancel,
}: {
  row: FormIntakeRowOut
  request: BecameOut
  names: SessionIndex
  view: AidView
  /** The toolbar status words after a save; the page keeps the row in view. */
  onSaved: (words: string) => void
  onCancel: () => void
}) {
  const correct = useAidCorrection()
  // Ruling 7: the request's amount now, a correction included.
  const current = request.current_ask ?? request.ask
  const [editing, setEditing] = useState(false)
  const [amount, setAmount] = useState(String(current))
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
  const busy = correct.isPending
  const parsed = parseMoneyInput(amount)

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
          },
        })
        .then(() => `✓ Updated: ${who}'s ${tiny} request is now ${formatMoney(value)}`)
    )
  }

  const title = editing ? `Update Amount · ${who} · ${tiny}` : `Request · ${who} · ${tiny}`
  const money = moneyApart([current, parsed.kind === 'ok' ? parsed.amount : null])
  const saves = parsed.kind === 'ok' ? `Saving makes the request ${money(parsed.amount)}.` : null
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
                <button
                  type="button"
                  className={KIT_BTN}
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
                  <span className={KIT_POPEN_META}>{`was ${money(current)}`}</span>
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
