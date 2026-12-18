import { useId, useState } from 'react'

import { useAidAwardTypePreview } from '../../../hooks/camperships/useAidAwardTypePreview'
import { useAidAwardType } from '../../../hooks/camperships/useAidWrites'
import { EditorField, EditorGrid } from '../../../kit/EditorLayout'
import { formatMoney } from '../../../kit/money'
import { Picker } from '../../../kit/Picker'
import type { ApiAidHouseholdPage, ApiAidHouseholdRequest } from '../../../types/api-types'
import { FormShell } from './CaseworkForms'
import { HH_GRID_TEXT } from './gridFields'
import { HH_EDITOR_SIDE_LEAD, HH_EDITOR_SIDE_NOTE } from './householdStyles'
import { useSubmit } from './useSubmit'

/** The server's limit on a note (`_Note`, 2000). */
const NOTE_MAX = 2000
const NOTE_REQUIRED = 'A note is required'
const UNCHANGED = 'Choose a different award type, or Back'
/** The picker's value for no type: the normal tables. */
const NORMAL = ''

interface FormProps {
  request: ApiAidHouseholdRequest
  page: ApiAidHouseholdPage
  onDone: () => void
}

/**
 * "Award Type…": mark a request with one of the season's full-cost award types, or take the mark off by choosing
 * Normal tables (CS-5). The types and their labels come from the page (the approved rules), never from here; the
 * line on the right is the real pricing path asked for the picked type, so it is never worked out in the browser.
 */
export function AwardTypeForm({ request, page, onDone }: FormProps) {
  const write = useAidAwardType()
  const requestId = request.row.request_id
  const standing = request.row.award_type?.key ?? NORMAL
  const types = page.award_types ?? []
  // The standing type is offered even if the rules no longer list it, so its mark can still be taken off.
  const standingType = request.row.award_type
  const choices =
    standingType != null && !types.some((t) => t.key === standingType.key)
      ? [...types, { key: standingType.key, label: standingType.label }]
      : types
  const [picked, setPicked] = useState(standing)
  const [note, setNote] = useState('')
  const ids = useId()
  const { busy, error, attempt } = useSubmit()
  const preview = useAidAwardTypePreview(requestId, picked === NORMAL ? null : picked)
  const data = preview.data
  const changed = picked !== standing

  const submit = () =>
    attempt(() => {
      if (!changed) return UNCHANGED
      if (note.trim() === '') return NOTE_REQUIRED
      return () =>
        write
          .mutateAsync({
            requestId,
            body: { type_key: picked === NORMAL ? null : picked, note: note.trim() },
          })
          .then(onDone)
    })

  const lead =
    preview.error !== null ? (
      preview.error.message
    ) : data === undefined ? (
      'Working out Round 1…'
    ) : data.round1_after == null || data.round1_before == null ? (
      "If you save: Round 1 can't be priced yet"
    ) : (
      <>
        If you save: Round 1 becomes <b>{formatMoney(data.round1_after)}</b>, was{' '}
        {formatMoney(data.round1_before)}
      </>
    )

  return (
    <FormShell
      head="Award type"
      submitLabel="Save the Award Type"
      busy={busy}
      error={error}
      onSubmit={submit}
      onCancel={onDone}
      side={
        <>
          <div data-testid="award-type-lead" className={HH_EDITOR_SIDE_LEAD}>
            {lead}
          </div>
          {data?.label != null && picked !== NORMAL && (
            <>
              <div className={HH_EDITOR_SIDE_NOTE}>
                The full cost {formatMoney(data.cost ?? 0)}, less the partner’s share{' '}
                {formatMoney(data.outside_grants ?? 0)}, plus the{' '}
                {formatMoney(data.extra_amount ?? 0)} extra.
              </div>
              <div className={HH_EDITOR_SIDE_NOTE}>
                {data.allows_appeal === false
                  ? `No appeal (${data.label} doesn’t allow one). `
                  : ''}
                {data.counts_toward_budget === false
                  ? 'Does not count toward the budget.'
                  : 'Counts toward the budget.'}
              </div>
            </>
          )}
        </>
      }
    >
      <EditorGrid>
        <EditorField label="Award type">
          <Picker
            label="Award type"
            size="field"
            value={picked}
            onChange={setPicked}
            options={[
              { value: NORMAL, label: 'Normal tables' },
              ...choices.map((t) => ({ value: t.key, label: t.label })),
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
