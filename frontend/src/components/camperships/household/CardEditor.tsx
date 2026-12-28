import { useCallback, useImperativeHandle, useRef, useState, type Ref } from 'react'

import { useAidEditorPreview } from '../../../hooks/camperships/useAidEditorPreview'
import { useAidKeyAsk, useAidRound3Amount } from '../../../hooks/camperships/useAidWrites'
import type { ApiAidHouseholdPage, ApiAidHouseholdRequest } from '../../../types/api-types'
import { campToday } from '../../../kit/dates'
import { EMPTY_NOTE_KEPT, REASON_POLICY } from '../editor/editor'
import { formatExactMoney, formatMoney } from '../../../kit/money'
import type { PreviewHousehold } from '../editor/editorPreview'
import {
  RequestEditor,
  type EditorDraftReport,
  type EditorFrame,
  type EditorPreview,
  type EditorSave,
} from '../editor/RequestEditor'
import { askDay, askNote } from '../requests/gridEditor'
import type { CardEditKind } from './cardEdits'
import { openingAmount } from './cardPreviews'
import { householdChip, householdChipName, householdName } from './householdModel'
import { KIT_FIELD, KIT_FIELD_AREA } from '../../../kit/tokens'
import { EditorGrid } from '../../../kit/EditorLayout'
import { HH_EDITOR_SIDE_LEAD, HH_EDITOR_SIDE_NOTE } from './householdStyles'
import { HH_NOTE } from '../../../kit/kitStyles'
import { HouseholdForm } from './ReasonForm'

const KIND = {
  appeal: { label: 'Round 2 ask', policy: REASON_POLICY.appeal_ask, submit: 'Save the Appeal' },
  round3_ask: { label: 'Round 3 ask', policy: REASON_POLICY.round3_ask, submit: 'Save the Ask' },
  round3_amount: {
    label: 'Round 3 amount',
    policy: REASON_POLICY.round3_amount,
    submit: 'Save the Amount',
  },
} as const

const IDLE: EditorPreview = { status: 'idle' }
const ignore = () => undefined

/**
 * The shared editor opened in place on a request card (§4.6; D22; Decision 23): the appeal's ask,
 * Round 3's ask with its statement of need, or Round 3's amount. While typing, the appeal and the
 * Round 3 amount show the preview (an ask alone prices nothing). Enter saves; Esc closes, but not
 * while a save is in flight (its refusal must be seen). A failed save keeps the editor open with what
 * was typed (the kit's editor holds it) and shows the error; so does one that changed nothing while
 * something typed would be lost (owner 12-26, 209).
 * Beside the fields, the card says what the edit makes the round and the request's new total
 * (Decision 40): the card's own line, the grid has its New total cell. Conformance #g6-r3 /
 * #g6-appeal: the kit form (HouseholdForm), its captions beside the fields on the left, that line
 * and the award's working on the right, and one buttons row with the save first, then Back. Opening
 * on an amount asks for its preview at once
 * (B24), so the line is there before any typing.
 */
export interface CardEditorHandle {
  /**
   * F2 4/5: every exit the page owns asks here first. Nothing typed: `go` now. Typed but not
   * saveable: the editor shows what is missing and `go` is NOT called. Saveable: the editor's own
   * write saves it (so saving and the error show here) and `go` runs once the save and the refresh
   * land. A failure keeps the editor open with what was typed and never calls `go`. A save already
   * in flight: `go` runs when it succeeds.
   */
  leave(go: () => void): void
}

interface CardEditorProps {
  request: ApiAidHouseholdRequest
  page: ApiAidHouseholdPage
  kind: CardEditKind
  onClose: () => void
  /** What is typed (null when nothing is), so the page knows an exit has something to save. */
  onDraftChange?: ((report: EditorDraftReport | null) => void) | undefined
  ref?: Ref<CardEditorHandle> | undefined
}

/**
 * Keyed by request and kind, so a change of either starts the mutations, the preview and the
 * typed note afresh: an appeal's note can never become a Round 3 statement of need.
 */
export function CardEditor(props: CardEditorProps) {
  return <CardEditorBody key={`${props.request.row.request_id}:${props.kind}`} {...props} />
}

function CardEditorBody({ request, page, kind, onClose, onDraftChange, ref }: CardEditorProps) {
  const row = request.row
  const ask = useAidKeyAsk()
  const amount = useAidRound3Amount()
  const householdOf = useCallback(
    (id: number): PreviewHousehold => ({
      chip: householdChip(page, id),
      name: householdChipName(page, id),
    }),
    [page]
  )
  const initial = openingAmount(row, kind)
  const writing = kind === 'round3_amount' ? amount : ask
  const priced = kind !== 'round3_ask'
  // B24, R2 (owner rulings 10-05): opening on an amount prices it at once, with no debounce, and
  // from the cache when the card prefetched it; typing re-previews through the field as before.
  // The body is keyed by request and kind, so the hook opens once per open.
  const preview = useAidEditorPreview(
    row.request_id,
    kind === 'appeal' ? 2 : 3,
    householdOf,
    priced ? initial : null
  )
  const lastReport = useRef<EditorDraftReport | null>(null)
  const goAfter = useRef<(() => void) | null>(null)
  const [showProblem, setShowProblem] = useState(false)
  // Why the last save wrote nothing, when closing would have dropped something typed.
  const [nothingSaved, setNothingSaved] = useState<string | null>(null)
  // A correction of an ask already there opens on its own note; a first ask on the policy's.
  const standingNote =
    kind === 'round3_amount' ? undefined : askNote(row, kind === 'appeal' ? 2 : 3)
  const whyNothing = (save: EditorSave): string | null => {
    if (kind === 'round3_amount') {
      const already = `Round 3 is already ${formatExactMoney(save.amount)}`
      return save.reason === ''
        ? `${already}. Change the amount, or Back.`
        : `${already}, so the note was not saved. Change the amount, or Back.`
    }
    return save.reason === '' && standingNote ? EMPTY_NOTE_KEPT : null
  }
  // A save that lands runs the exit waiting on it, else closes; a failure drops the exit.
  const done = (save: EditorSave) => ({
    onSuccess: (out: { readonly written: number } | undefined) => {
      const go = goAfter.current
      goAfter.current = null
      const nothing = out?.written === 0 ? whyNothing(save) : null
      if (nothing !== null) {
        setNothingSaved(nothing)
        return
      }
      if (go !== null) go()
      else onClose()
    },
    onError: () => {
      goAfter.current = null
    },
  })

  useImperativeHandle(ref, () => ({
    leave: (go) => {
      const report = lastReport.current
      if (report === null) {
        // Enter can send the figure as it stands: its refusal must be seen too (bug 184).
        if (writing.isPending) goAfter.current ??= go
        else go()
        return
      }
      if (report.save === null) {
        setShowProblem(true)
        return
      }
      if (goAfter.current !== null) return
      goAfter.current = go
      if (!writing.isPending) doSave(report.save)
    },
  }))

  const doSave = (save: EditorSave) => {
    const requestId = row.request_id
    setNothingSaved(null)
    if (kind === 'round3_amount') {
      amount.mutate({ requestId, body: { amount: save.amount, note: save.reason } }, done(save))
    } else if (kind === 'round3_ask') {
      ask.mutate(
        {
          requestId,
          body: {
            round: 3,
            amount: save.amount,
            asked_on: askDay(row, 3),
            statement_of_need: save.reason,
          },
        },
        done(save)
      )
    } else {
      ask.mutate(
        {
          requestId,
          body: { round: 2, amount: save.amount, asked_on: askDay(row, 2), note: save.reason },
        },
        done(save)
      )
    }
  }

  // Only a ready preview of a priced edit (an ask alone prices nothing) with both figures. A Round 3
  // amount waiting on finance is not the award yet, and its total leaves it out: say so.
  const shown = preview.preview
  // Owner Rev 3 (10-10, APPROVED): opened on an amount still waiting on finance, the server's total
  // leaves that amount out while the receipt counts it. Say so: the amount typed is the pending one.
  const round3 = row.rounds.find((r) => r.round === 3)
  const retypedPending =
    kind === 'round3_amount' &&
    shown.status === 'ready' &&
    shown.pendingApproval !== true &&
    shown.award != null &&
    round3?.pending_approval != null &&
    round3.pending_approval === shown.award
  const totalLine =
    kind !== 'round3_ask' &&
    shown.status === 'ready' &&
    shown.award != null &&
    shown.totalDecided != null
      ? shown.pendingApproval === true
        ? `Round 3 would be ${formatMoney(shown.award)} once finance approves · total stays ${formatMoney(shown.totalDecided)}`
        : retypedPending
          ? `Round 3 now ${formatMoney(shown.award)} (new total ${formatMoney(shown.totalDecided + shown.award)}, ${formatMoney(shown.award)} waiting for approval)`
          : `Round ${kind === 'appeal' ? '2' : '3'} now ${formatMoney(shown.award)} (new total ${formatMoney(shown.totalDecided)})`
      : null

  const busy = writing.isPending
  // Bug 184: leaving while a save is in flight would drop its refusal unseen (as Back, disabled then).
  const close = () => {
    if (!busy) onClose()
  }
  // Conformance #g6-appeal / #g6-r3 (owner 10-10): the kit EditorForm, band-tinted on the white card,
  // the caption beside each field, the action first on one buttons row.
  const frame: EditorFrame = {
    grid: true,
    label: '',
    amount: `${KIT_FIELD} w-24 text-right tabular-nums`,
    text: `${KIT_FIELD} w-full`,
    area: `${KIT_FIELD_AREA} field-sizing-content max-h-56 w-full`,
    render: (parts) => (
      <HouseholdForm
        head={`Editing · ${KIND[kind].label}`}
        aside={`${householdName(page, row.household_cm_id)} · household ${row.household_cm_id} · person ${row.person_cm_id}`}
        side={
          !priced ? (
            'An ask alone prices nothing: finance sets the Round 3 amount.'
          ) : shown.status === 'idle' ? (
            'Type an amount to see the award.'
          ) : (
            <>
              {totalLine !== null && <div className={HH_EDITOR_SIDE_LEAD}>{totalLine}</div>}
              <div className={totalLine !== null ? HH_EDITOR_SIDE_NOTE : HH_NOTE}>
                {parts.result}
              </div>
            </>
          )
        }
        submitLabel={KIND[kind].submit}
        busy={busy}
        refusals={parts.problemWords}
        keys={parts.keys}
        onSubmit={parts.save}
        onCancel={parts.cancel}
      >
        <EditorGrid columns={2}>
          {parts.amount}
          {parts.note}
        </EditorGrid>
      </HouseholdForm>
    ),
  }

  return (
    // D23: headed with what is being edited ("Editing · Round 2 ask") and whose request it is (the
    // form's head). Esc from the footer's buttons closes too (the fields hear their own, and mark it
    // handled).
    <div
      data-aid-editor=""
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault()
          close()
        }
      }}
    >
      <RequestEditor
        familyName={householdName(page, row.household_cm_id)}
        householdCmId={row.household_cm_id}
        personCmId={row.person_cm_id}
        amountLabel={KIND[kind].label}
        initialAmount={initial}
        policy={KIND[kind].policy}
        initialNote={standingNote}
        today={campToday()}
        preview={priced ? preview.preview : IDLE}
        onAmountChange={priced ? preview.onAmountChange : ignore}
        onSave={doSave}
        onCancel={close}
        showProblem={showProblem}
        onDraftChange={(report) => {
          lastReport.current = report
          onDraftChange?.(report)
        }}
        saving={busy}
        saveError={writing.error?.message ?? nothingSaved}
        layout="card"
        frame={frame}
      />
    </div>
  )
}
