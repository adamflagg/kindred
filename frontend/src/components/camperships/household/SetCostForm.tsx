import { useId, useState } from 'react'

import { useAidCostOverride } from '../../../hooks/camperships/useAidWrites'
import type { ApiAidHouseholdPage, ApiAidHouseholdRequest } from '../../../types/api-types'
import { Picker } from '../../../kit/Picker'
import { EditorField, EditorGrid } from '../../../kit/EditorLayout'
import { costReasonOptions } from './costReasons'
import { parseMoneyInput } from '../editor/editor'
import { formatMoney, moneyApart, toCents } from '../../../kit/money'
import { FormShell } from './CaseworkForms'
import { HH_EDITOR_SIDE_LEAD, HH_EDITOR_SIDE_NOTE, HH_EDITOR_SIDE_WARN } from './householdStyles'
import { HH_GRID_TEXT, HH_GRID_UNIT, HH_GRID_MONEY } from './gridFields'
import { useSubmit } from './useSubmit'

/** The server's limit on a note (`_Note`, 2000). */
const NOTE_MAX = 2000
const NOTE_REQUIRED = 'A note is required'
const POSTED_WARNING =
  'A round is already posted: this cost changes the later rounds, never the money already posted.'

/** Whether any round of the request is posted: a new cost never moves that money. */
function anyPosted(request: ApiAidHouseholdRequest): boolean {
  return request.row.rounds.some((round) => round.status === 'posted' || round.posted !== null)
}

/** What the rules price the request at, and where from; null when they can't price it. */
function rulesPrice(request: ApiAidHouseholdRequest): { amount: number; source: string } | null {
  const { rules_cost: cost, rules_cost_from: from } = request.row
  if (cost === null || cost === undefined) return null
  return {
    amount: cost,
    source: from === 'per_person' ? 'from the per-person fee' : 'the catalog fee',
  }
}

interface FormProps {
  request: ApiAidHouseholdRequest
  page: ApiAidHouseholdPage
  onDone: () => void
}

/**
 * "Set Cost…" (cost override v2, spec section 10): the cost to price the request at, a reason from
 * the season's list and a required note. The right column says what saving does, against the price
 * the rules give it (or the cost staff already set).
 */
export function SetCostForm({ request, page, onDone }: FormProps) {
  const write = useAidCostOverride()
  const { row } = request
  const set = row.cost_override ?? null
  const [cost, setCost] = useState(set === null ? '' : String(set.amount))
  const [reason, setReason] = useState(
    set !== null && page.override_reasons?.includes(set.reason_code) === true ? set.reason_code : ''
  )
  const [note, setNote] = useState('')
  const ids = useId()
  const { busy, error, attempt } = useSubmit()
  const typed = parseMoneyInput(cost)
  const price = rulesPrice(request)
  // Left at the cost staff already set, "instead of" that same cost reads as nothing: compare it with
  // what the rules say, and with nothing to compare, say nothing.
  const unchanged =
    typed.kind === 'ok' && set !== null && toCents(typed.amount) === toCents(set.amount)
  const replaced = set !== null && !unchanged ? set.amount : (price?.amount ?? null)
  const money = moneyApart([typed.kind === 'ok' ? typed.amount : null, replaced])
  const was =
    set !== null
      ? `${money(set.amount)} (set by staff)`
      : price === null
        ? null
        : `${money(price.amount)}, ${price.source}`
  const perPersonHeadcount = reason === 'headcount' && row.rules_cost_from === 'per_person'

  const submit = () =>
    attempt(() => {
      if (typed.kind === 'empty') return 'Type the cost'
      if (typed.kind === 'invalid') return 'Type the cost in dollars, like 1275 or 1275.50'
      if (reason === '') return 'Choose a reason'
      if (note.trim() === '') return NOTE_REQUIRED
      return () =>
        write
          .mutateAsync({
            requestId: row.request_id,
            body: { amount: typed.amount, reason_code: reason, note: note.trim() },
          })
          .then(onDone)
    })

  const placeholder =
    row.rules_cost === null || row.rules_cost === undefined
      ? undefined
      : String(Math.round(row.rules_cost))
  return (
    <FormShell
      head="Cost"
      submitLabel="Set the Cost"
      busy={busy}
      error={error}
      onSubmit={submit}
      onCancel={onDone}
      side={
        <>
          {typed.kind === 'ok' ? (
            unchanged && price === null ? null : (
              <div data-testid="set-cost-lead" className={HH_EDITOR_SIDE_LEAD}>
                <b>{money(typed.amount)}</b> instead of{' '}
                {unchanged && price !== null
                  ? `${money(price.amount)} from the rules`
                  : (was ?? 'no price')}
              </div>
            )
          ) : (
            <div className={`${HH_EDITOR_SIDE_LEAD} text-muted-foreground`}>
              Type the cost to see it here
            </div>
          )}
          {perPersonHeadcount && (
            <div className={HH_EDITOR_SIDE_NOTE}>
              To change who is counted, use Number of People… instead: the cost then follows the
              per-person rates.
            </div>
          )}
          <div className={HH_EDITOR_SIDE_NOTE}>
            Rounds not yet posted are worked out again on this cost.
          </div>
          {anyPosted(request) && <div className={HH_EDITOR_SIDE_WARN}>{POSTED_WARNING}</div>}
        </>
      }
    >
      <EditorGrid>
        <EditorField label="Cost" htmlFor={`${ids}cost`}>
          <span className={HH_GRID_UNIT}>
            $
            <input
              id={`${ids}cost`}
              aria-label="Cost"
              type="text"
              inputMode="decimal"
              value={cost}
              placeholder={placeholder}
              onChange={(event) => setCost(event.target.value)}
              className={HH_GRID_MONEY}
            />
          </span>
        </EditorField>
        <EditorField label="Reason">
          {/* The kit picker (design-language §3; conformance gap 1): not a name, so compact. */}
          <Picker
            label="Reason"
            size="field"
            value={reason}
            onChange={setReason}
            options={[
              { value: '', label: 'Choose a reason…' },
              ...costReasonOptions(page.override_reasons ?? []),
            ]}
          />
        </EditorField>
        <EditorField label="Note" wide htmlFor={`${ids}note`}>
          <input
            id={`${ids}note`}
            aria-label="Note"
            type="text"
            value={note}
            maxLength={NOTE_MAX}
            onChange={(event) => setNote(event.target.value)}
            className={HH_GRID_TEXT}
          />
        </EditorField>
      </EditorGrid>
    </FormShell>
  )
}

/** "Clear" on a cost staff set: why, and what the cost goes back to. */
export function ClearCostForm({ request, onDone }: FormProps) {
  const write = useAidCostOverride()
  const [note, setNote] = useState('')
  const boxId = useId()
  const { busy, error, attempt } = useSubmit()
  const price = rulesPrice(request)

  const submit = () =>
    attempt(() => {
      if (note.trim() === '') return NOTE_REQUIRED
      return () =>
        write
          .mutateAsync({
            requestId: request.row.request_id,
            body: { amount: null, note: note.trim() },
          })
          .then(onDone)
    })

  return (
    <FormShell
      head="Clearing the cost"
      submitLabel="Clear the Cost"
      busy={busy}
      error={error}
      onSubmit={submit}
      onCancel={onDone}
      side={
        <>
          <div data-testid="clear-cost-lead" className={HH_EDITOR_SIDE_LEAD}>
            {price === null ? (
              'Back to no fee yet'
            ) : (
              <>
                Back to <b>{formatMoney(price.amount)}</b>, {price.source}
              </>
            )}
          </div>
          {anyPosted(request) && <div className={HH_EDITOR_SIDE_WARN}>{POSTED_WARNING}</div>}
        </>
      }
    >
      <EditorGrid columns={2}>
        <EditorField label="Why clear" wide htmlFor={boxId}>
          <input
            id={boxId}
            aria-label="Why clear"
            type="text"
            value={note}
            maxLength={NOTE_MAX}
            onChange={(event) => setNote(event.target.value)}
            className={HH_GRID_TEXT}
          />
        </EditorField>
      </EditorGrid>
    </FormShell>
  )
}
