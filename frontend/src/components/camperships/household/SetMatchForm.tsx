import { useId, useState } from 'react'

import { useAidRecordMatch } from '../../../hooks/camperships/useAidWrites'
import type { ApiAidHouseholdPage, ApiAidHouseholdRequest } from '../../../types/api-types'
import { AidPicker } from '../../../kit/AidPicker'
import { EditorField, EditorGrid } from '../../../kit/EditorLayout'
import { parseMoneyInput } from '../common/editor'
import { formatMoney } from '../../../kit/money'
import { FormShell } from './CaseworkForms'
import { HH_EDITOR_SIDE_LEAD, HH_EDITOR_SIDE_NOTE, HH_EDITOR_SIDE_WARN } from './householdStyles'
import { HH_GRID_TEXT, HH_GRID_UNIT, HH_GRID_MONEY } from './gridFields'
import { useSubmit } from './useSubmit'

/** The server's limit on a note (`_Note`, 2000). */
const NOTE_MAX = 2000
const NOTE_REQUIRED = 'A note is required'
const POSTED_WARNING =
  'Round 1 is already posted: a match recorded now is its own line, and needs its own offer.'

interface FormProps {
  request: ApiAidHouseholdRequest
  page: ApiAidHouseholdPage
  onDone: () => void
}

/**
 * "Set Match…": the camp's match on Round 1 (a match fund, an amount and a required note). Typing 0 removes a
 * match. The funds come from the page (`match_funds`, data): with one the form names it, with more it asks which,
 * and with none it draws nothing.
 */
export function SetMatchForm({ request, page, onDone }: FormProps) {
  const write = useAidRecordMatch()
  const round1 = request.row.rounds.find((r) => r.round === 1)
  const standingKey = round1?.match_fund_key ?? null
  // The match staff recorded, wherever its money sits: inside Round 1, a late match waiting for its offer, or one a held
  // Round 1 prices none of.
  const inside = round1?.match ?? null
  const standing = inside ?? round1?.match_recorded ?? round1?.late_match?.amount ?? null
  const standingName =
    round1?.match_fund_name ??
    round1?.match_recorded_fund_name ??
    round1?.late_match?.fund_name ??
    ''
  // The funds staff can pick, plus the standing one when it has stopped being a match fund (so its match can be
  // removed): found by key, never by display name, and labelled by its name if known, else its key.
  const seasonFunds = page.match_funds ?? []
  const funds =
    standingKey !== null && !seasonFunds.some((f) => f.key === standingKey)
      ? [...seasonFunds, { key: standingKey, name: standingName || standingKey }]
      : seasonFunds
  const standingFund = funds.find((fund) => fund.key === standingKey) ?? null
  const [amount, setAmount] = useState(standing === null ? '' : String(standing))
  const [fundKey, setFundKey] = useState(
    funds.length === 1 ? (funds[0]?.key ?? '') : (standingFund?.key ?? '')
  )
  const [note, setNote] = useState('')
  const ids = useId()
  const { busy, error, attempt } = useSubmit()
  if (funds.length === 0) return null
  const typed = parseMoneyInput(amount)
  const fund = funds.find((f) => f.key === fundKey) ?? null
  // Posted with no match inside it: a match recorded now is its own line. One already inside is locked (no form).
  const posted = round1?.status === 'posted' && inside === null

  const submit = () =>
    attempt(() => {
      if (typed.kind === 'empty') return 'Type the match amount'
      if (typed.kind === 'invalid') return 'Type the match in dollars, like 500 or 500.50'
      if (fund === null) return 'Choose a fund'
      if (note.trim() === '') return NOTE_REQUIRED
      return () =>
        write
          .mutateAsync({
            requestId: request.row.request_id,
            body: { fund_key: fund.key, amount: typed.amount, note: note.trim() },
          })
          .then(onDone)
    })

  return (
    <FormShell
      head="Match"
      submitLabel="Set the Match"
      busy={busy}
      error={error}
      onSubmit={submit}
      onCancel={onDone}
      side={
        <>
          <div data-testid="set-match-lead" className={HH_EDITOR_SIDE_LEAD}>
            {typed.kind === 'ok' && typed.amount === 0 ? (
              standing === null ? (
                'No match to remove'
              ) : (
                `Removes the match${fund === null ? '' : ` from ${fund.name}`}`
              )
            ) : (
              <>
                {typed.kind === 'ok' ? <b>{formatMoney(typed.amount)}</b> : 'A match'}
                {fund === null ? '' : ` from ${fund.name}`}
              </>
            )}
          </div>
          <div className={HH_EDITOR_SIDE_NOTE}>
            The match is part of Round 1. Type 0 to remove it.
          </div>
          {posted && <div className={HH_EDITOR_SIDE_WARN}>{POSTED_WARNING}</div>}
        </>
      }
    >
      <EditorGrid>
        {funds.length > 1 && (
          <EditorField label="Fund">
            <AidPicker
              label="Fund"
              size="field"
              value={fundKey}
              onChange={setFundKey}
              options={[
                { value: '', label: 'Choose a fund…' },
                ...funds.map((f) => ({ value: f.key, label: f.name })),
              ]}
            />
          </EditorField>
        )}
        <EditorField label="Match" htmlFor={`${ids}amount`}>
          <span className={HH_GRID_UNIT}>
            $
            <input
              id={`${ids}amount`}
              aria-label="Match amount"
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              className={HH_GRID_MONEY}
            />
          </span>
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
