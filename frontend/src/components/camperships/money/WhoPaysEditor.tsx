import { useState } from 'react'

import { useAidSetPayer } from '../../../hooks/camperships/useWhoPaysWrites'
import { hasStatus } from '../../../services/camperships/aidApi'
import type { ApiAidFund, ApiAidFundTerms, ApiAidSourceRow } from '../../../types/api-types'
import { AidPicker } from '../kit/AidPicker'
import {
  CS_AMBER_NOTE,
  CS_BTN,
  CS_BTN2,
  CS_FGRID_LABEL,
  CS_FIELD,
  CS_POPEN_TEXT,
} from '../kit/csType'
import { EditorActions, EditorForm } from '../kit/EditorLayout'
import {
  consequenceWords,
  isArchived,
  NOT_AID,
  whoPaysOptions,
  type WhoPaysOption,
} from './fundersModel'
import { refusalWords } from './refusal'

/** The server's limit on a note (`_Reason`). */
const NOTE_MAX = 2000

/**
 * "Who pays" for one CampMinder line (who-pays spec §5, §9; mock `whoPaysEditor`): one picker (the camp's own funds,
 * the outside ones A–Z, Not aid), an optional note logged with the decision, and what the pick does in plain words.
 * `canPickCampSide` false (development) leaves the camp's own funds out. A line paid by an archived fund names it,
 * marked archived, as a choice that can't be picked again: a live payer replaces it.
 */
export function WhoPaysEditor({
  source,
  funds,
  terms,
  year,
  canPickCampSide,
  onCancel,
  onDone,
}: {
  source: ApiAidSourceRow
  funds: readonly ApiAidFund[]
  terms: readonly ApiAidFundTerms[]
  year: number
  canPickCampSide: boolean
  onCancel: () => void
  /** The decision saved: the status words and who pays now. */
  onDone: (words: string, payer: string) => void
}) {
  const setPayer = useAidSetPayer()
  const live = whoPaysOptions(funds, terms, year, canPickCampSide)
  const current = source.payer
  const archivedPayer =
    current !== '' && current !== NOT_AID && !live.some((o) => o.value === current)
      ? funds.find((f) => f.key === current && isArchived(f))
      : undefined
  const options: WhoPaysOption[] =
    archivedPayer === undefined
      ? live
      : [
          {
            value: archivedPayer.key,
            label: `${archivedPayer.name} · archived`,
            group: 'Now',
            title: 'Archived: hidden from the pickers. Pick who pays now.',
            disabled: true,
            fund: archivedPayer,
            terms: null,
          },
          ...live,
        ]
  const [picked, setPicked] = useState(options.some((o) => o.value === current) ? current : '')
  const [note, setNote] = useState('')
  const [refusal, setRefusal] = useState<string | null>(null)
  const busy = setPayer.isPending
  const chosen = live.find((o) => o.value === picked)
  const changed = chosen !== undefined && picked !== current
  const reason =
    chosen === undefined ? 'Pick who pays.' : changed ? undefined : 'Nothing to save yet.'

  const save = async () => {
    if (!changed) return
    setRefusal(null)
    try {
      await setPayer.mutateAsync({
        sourceId: source.id,
        body: { payer: picked, ...(note.trim() === '' ? {} : { note: note.trim() }) },
      })
      const name = picked === NOT_AID ? 'Not aid' : (chosen.fund?.name ?? chosen.label)
      onDone(`${source.description}: ${name}.`, picked)
    } catch (caught) {
      // The picker judges the camp's side by the season shown, the server by the current one: a refusal it didn't
      // predict reads in the server's own words, under the picker.
      setRefusal(
        hasStatus(caught, 403) && caught instanceof Error ? caught.message : refusalWords(caught)
      )
    }
  }

  return (
    <form
      data-testid="who-pays-editor"
      data-aid-editor=""
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          if (!busy) onCancel()
        }
      }}
    >
      <EditorForm
        title={`Who pays for “${source.description}”?`}
        heading="phead"
        actions={
          <EditorActions reason={reason}>
            <button type="submit" className={CS_BTN} disabled={!changed || busy}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className={CS_BTN2} disabled={busy} onClick={onCancel}>
              Back
            </button>
          </EditorActions>
        }
      >
        {/* The mock's .row: the picker at its 300px, the note beside it. */}
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
          <label className="flex items-center gap-1.5">
            <span className={CS_FGRID_LABEL}>Who pays</span>
            <AidPicker
              label="Who pays"
              size="field"
              className="w-[300px]"
              fill
              value={picked}
              options={options}
              placeholder="— pick —"
              onChange={(value) => {
                setPicked(value)
                setRefusal(null)
              }}
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span className={CS_FGRID_LABEL}>Note (optional)</span>
            <input
              type="text"
              aria-label="Note"
              placeholder="logged with your name"
              className={`${CS_FIELD} w-[260px]`}
              maxLength={NOTE_MAX}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </div>
        {refusal !== null && (
          <p data-testid="who-pays-refusal" className={`${CS_AMBER_NOTE} mt-1`}>
            {refusal}
          </p>
        )}
        <p className={`${CS_POPEN_TEXT} mt-1 mb-0.5`}>{consequenceWords(chosen)}</p>
      </EditorForm>
    </form>
  )
}
