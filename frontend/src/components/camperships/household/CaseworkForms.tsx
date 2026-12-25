import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

import { useAidApplication } from '../../../hooks/camperships/useAidApplication'
import { Picker } from '../../../kit/Picker'
import {
  useAidCorrection,
  useAidDuplicate,
  useAidHeadcount,
  useAidHouseholdShare,
  useAidSessionResolve,
} from '../../../hooks/camperships/useAidWrites'
import type {
  ApiAidAnswer,
  ApiAidHouseholdPage,
  ApiAidHouseholdRequest,
  ApiAidHouseholdShareIn,
  ApiAidIncome,
} from '../../../types/api-types'
import {
  correctionValue,
  duplicateSurvivors,
  fieldKind,
  headcountOf,
  namedHolder,
  parseCount,
  parsePercent,
} from './caseworkModel'
import type { EditorExits } from './editorExits'
import {
  correctLabel,
  correctionPicks,
  formsSayWords,
  householdHeldBy,
  settleWords,
} from './formsModel'
import { answerWords, camperOf, labelOf, labelWords } from './householdModel'
import { EditorActions, EditorField, EditorForm, EditorGrid } from '../../../kit/EditorLayout'
import { KIT_BTN2, KIT_LINK_INLINE } from '../../../kit/tokens'
import { Segmented } from '../../../kit/Segmented'
import { HouseholdForm, REASON_PLACEHOLDER } from './ReasonForm'
import { HH_GRID_ID, HH_GRID_NUMBER, HH_GRID_TEXT, HH_GRID_UNIT, HH_GRID_USED } from './gridFields'
import { useSubmit } from './useSubmit'

export function FormShell({
  head,
  aside,
  submitLabel,
  busy,
  error,
  onSubmit,
  onCancel,
  side,
  foot,
  onWhite = true,
  children,
}: {
  /** The editor's head: what the form does, in sentence case. */
  head: string
  /** A muted aside beside the head (Correct…: the forms' figures). */
  aside?: string | undefined
  submitLabel: string
  busy: boolean
  error: string | null
  onSubmit: () => void
  onCancel: () => void
  /** What saving does, on the right under "If you save"; the fields alone without it. */
  side?: ReactNode
  /** Another sentence for the buttons' row, before the key hint (Correct…: what saving settles). */
  foot?: string | null | undefined
  /** False on a row's cream (Form intake B4): the white card. */
  onWhite?: boolean
  /** The fields: an EditorGrid of EditorFields (conformance #g6). */
  children: ReactNode
}) {
  // Esc is heard on the form, so the form takes focus as it opens, on its first field, as
  // ReasonForm does.
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    // A kit picker's button (aria-haspopup="listbox") counts as a field, as the native select did.
    form.current
      ?.querySelector<HTMLElement>(
        'input:not(:disabled), select:not(:disabled), button[aria-haspopup="listbox"]:not(:disabled)'
      )
      ?.focus()
  }, [])
  return (
    <HouseholdForm
      formRef={form}
      head={head}
      aside={aside}
      side={side}
      submitLabel={submitLabel}
      busy={busy}
      refusals={[error]}
      foot={foot}
      onSubmit={onSubmit}
      onCancel={onCancel}
      onWhite={onWhite}
    >
      {children}
    </HouseholdForm>
  )
}

function ReasonInput({
  value,
  onChange,
  optional = false,
}: {
  value: string
  onChange: (value: string) => void
  /** Say "(optional)" beside the label (Correct…: owner ruling 10-05). */
  optional?: boolean
}) {
  const boxId = useId()
  return (
    <EditorField
      wide
      htmlFor={boxId}
      label={
        optional ? (
          <>
            Reason <span className="opacity-75">(optional)</span>
          </>
        ) : (
          'Reason'
        )
      }
    >
      <input
        id={boxId}
        aria-label="Reason"
        type="text"
        placeholder={optional ? undefined : REASON_PLACEHOLDER}
        value={value}
        maxLength={2000}
        onChange={(event) => onChange(event.target.value)}
        className={HH_GRID_TEXT}
      />
    </EditorField>
  )
}

function Note({
  head,
  children,
  onBack,
}: {
  head: string
  children: ReactNode
  onBack: () => void
}) {
  // As FormShell: Esc is heard on the box, so its Back takes focus as it opens.
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    back.current?.focus()
  }, [])
  return (
    <div
      data-editor-box=""
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onBack()
        }
      }}
    >
      <EditorForm
        onWhite
        heading="phead"
        title={head}
        actions={
          <EditorActions>
            <button ref={back} type="button" className={KIT_BTN2} onClick={onBack}>
              Back
            </button>
          </EditorActions>
        }
      >
        <span className="text-muted-foreground text-[13px]">{children}</span>
      </EditorForm>
    </div>
  )
}

const REASON_REQUIRED = 'A reason is required'
/** The Use control's last segment: no form's figure, the Used field typed by hand. */
const ANOTHER_FIGURE = '\u0000another'

function CorrectionForm({
  page,
  income,
  answer,
  onClose,
}: {
  page: ApiAidHouseholdPage
  income: ApiAidIncome
  answer: ApiAidAnswer
  onClose: () => void
}) {
  const correct = useAidCorrection()
  const [value, setValue] = useState(answer.effective)
  // Typed in the box since a pick last filled it.
  const [typed, setTyped] = useState(false)
  const [reason, setReason] = useState('')
  const { busy, error, attempt } = useSubmit()
  // The Used field's box: its typed box, or the Yes/No picker for a flag.
  const field = useRef<HTMLDivElement & HTMLLabelElement>(null)
  const kind = fieldKind(answer)
  const picks = correctionPicks(page, income, answer)
  // The pick the field holds now, read from the figure itself: typing a form's figure picks it too.
  const same = (a: string, b: string) => {
    const x = correctionValue(kind, a)
    const y = correctionValue(kind, b)
    return x.kind === 'ok' && y.kind === 'ok' && x.value === y.value
  }
  // A form left blank has no figure to read, and is still the way back. Only its pick says so: a box emptied by hand
  // is a figure not typed yet, and saving it must not undo the correction.
  const picked = picks.find(
    (pick) => same(pick.value, value) || (!typed && pick.value.trim() === value.trim())
  )

  /**
   * `raw` null is the way back to the form's figure: the one-form "The form's $X" pick. A form's
   * figure where the forms disagree goes as a figure, since only a correction settles the conflict.
   * The reason is optional (owner ruling 10-05): blank goes as '', since `CorrectionCreate.reason`
   * is a required string.
   */
  const send = (raw: string | null) =>
    attempt(() => {
      const parsed = correctionValue(kind, raw)
      if (parsed.kind === 'invalid') return parsed.reason
      return () =>
        correct
          .mutateAsync({
            year: page.year,
            householdCmId: income.household_cm_id,
            body: { field: answer.field, new_value: parsed.value, reason: reason.trim() },
          })
          .then(onClose)
    })

  const usedId = useId()
  const label = answerWords(answer.field)
  const settles = settleWords(
    income,
    answer,
    householdHeldBy(page, income.household_cm_id, 'household_answer_conflict')
  )
  const used =
    kind === 'flag' ? (
      <Picker
        label={label}
        size="field"
        value={value}
        onChange={setValue}
        options={[
          { value: 'true', label: 'Yes' },
          { value: 'false', label: 'No' },
        ]}
        className="self-start"
      />
    ) : (
      <input
        id={usedId}
        aria-label={label}
        type="text"
        inputMode="decimal"
        value={value}
        onChange={(event) => {
          setValue(event.target.value)
          setTyped(true)
        }}
        className={HH_GRID_USED}
      />
    )
  // #g6-correct: the four-column grid (two for a Yes/No figure); a Use segment fills Used.
  return (
    <FormShell
      head={`Correcting · ${label}`}
      aside={formsSayWords(page, income, answer) ?? undefined}
      submitLabel="Save the Correction"
      busy={busy}
      error={error}
      onSubmit={() => send(picked?.revert === true ? null : value)}
      onCancel={onClose}
      foot={settles}
    >
      {/* #g6-correct: Use is the kit's segmented control; a Yes/No figure has nothing to pick between. */}
      <EditorGrid columns={kind === 'flag' ? 2 : 4}>
        {picks.length > 0 && (
          <EditorField label="Use" wide>
            <Segmented
              label="Use"
              value={picked === undefined ? ANOTHER_FIGURE : picked.label}
              options={[
                ...picks.map((pick) => ({
                  value: pick.label,
                  label: pick.label,
                  disabled: busy,
                })),
                { value: ANOTHER_FIGURE, label: 'Another figure', disabled: busy },
              ]}
              onChange={(next) => {
                const pick = picks.find((candidate) => candidate.label === next)
                if (pick !== undefined) {
                  setValue(pick.value)
                  setTyped(false)
                  return
                }
                const used = field.current?.querySelector<HTMLElement>('input, button')
                used?.focus()
                if (used instanceof HTMLInputElement) used.select()
              }}
            />
          </EditorField>
        )}
        {/* The typed box keeps a real label, so a click on "Used" focuses it (#3147 scan). A picker's
            options inside a <label> would hand every click back to its button, so it gets none. */}
        <EditorField label="Used" htmlFor={kind === 'flag' ? undefined : usedId}>
          <div ref={field}>{used}</div>
        </EditorField>
        {kind !== 'flag' && (
          // The rest of the Used row stays empty, as the mock draws it, so Reason starts a new row.
          <>
            <span />
            <span />
          </>
        )}
        <ReasonInput value={reason} onChange={setReason} optional />
      </EditorGrid>
    </FormShell>
  )
}

/**
 * "Correct…" on an income answer (main spec §9.3): the corrected figure beside the form's, with an
 * optional reason. The form mounts only while open, so each opening starts from the answer as it
 * now stands. Opening it first leaves the page's open money editor, when `exits` is given (one open
 * editor).
 * The income panel holds `open` (`onOpenChange`), so it can draw the form in a row of its own (B30).
 * On an answer the forms still disagree on, the button reads "Choose Which Form…" (household-v4
 * section 3) and opens the same row.
 */
export function IncomeCorrection({
  page,
  income,
  answer,
  exits,
  open: openProp,
  onOpenChange,
}: {
  page: ApiAidHouseholdPage
  income: ApiAidIncome
  answer: ApiAidAnswer
  exits?: EditorExits | undefined
  open?: boolean | undefined
  onOpenChange?: ((open: boolean) => void) | undefined
}) {
  const [ownOpen, setOwnOpen] = useState(false)
  const open = openProp ?? ownOpen
  const setOpen = onOpenChange ?? setOwnOpen
  if (fieldKind(answer) === 'override') return null
  if (!open) {
    return (
      <button
        type="button"
        // D29: always there, never revealed by pointing at the row. Drawn as the kit's green link (#3803).
        className={`${KIT_LINK_INLINE} cursor-pointer whitespace-nowrap`}
        onClick={() => {
          if (exits === undefined) setOpen(true)
          else exits.beforeLeave(() => setOpen(true))
        }}
      >
        {correctLabel(income, answer)}
      </button>
    )
  }
  return (
    <CorrectionForm page={page} income={income} answer={answer} onClose={() => setOpen(false)} />
  )
}

/**
 * "Payer Shares…" (main spec §9.2): one household's share, as a percentage. With two shares the
 * tool fills the other. A household not on the page is added by its CampMinder id. Percent only:
 * the dollar path needs an award source it is not wired with (review I2).
 */
export function ShareForm({
  request,
  page,
  onDone,
}: {
  request: ApiAidHouseholdRequest
  page: ApiAidHouseholdPage
  onDone: () => void
}) {
  const share = useAidHouseholdShare()
  const [household, setHousehold] = useState(String(request.row.household_cm_id))
  const [otherId, setOtherId] = useState('')
  const [value, setValue] = useState('')
  const [reason, setReason] = useState('')
  const ids = useId()
  const { busy, error, attempt } = useSubmit()

  const submit = () =>
    attempt(() => {
      const id = parseCount(household === 'other' ? otherId : household, Number.MAX_SAFE_INTEGER)
      if (id.kind === 'invalid' || id.value <= 0) return "Enter the other household's CampMinder id"
      const pct = parsePercent(value)
      if (pct.kind === 'invalid') return pct.reason
      const body: ApiAidHouseholdShareIn = { share_pct: pct.value, reason: reason.trim() }
      if (reason.trim() === '') return REASON_REQUIRED
      return () =>
        share
          .mutateAsync({ requestId: request.row.request_id, householdCmId: id.value, body })
          .then(onDone)
    })

  return (
    <FormShell
      head="Payer shares"
      submitLabel="Set the Share"
      busy={busy}
      error={error}
      onSubmit={submit}
      onCancel={onDone}
      side={
        <>
          With one other household on this request, this tool fills the other household&apos;s
          share. A lone partial share holds the request until a second share is added.
        </>
      }
    >
      <EditorGrid columns="payer">
        <EditorField label="Household">
          {/* A name picker (owner 10-10): it fills its column and cuts only beyond it. */}
          <Picker
            label="Household"
            size="field"
            fill
            value={household}
            onChange={setHousehold}
            options={[
              ...page.households.map((h) => {
                // #3025: the label (and its tie-break) tells two households apart; before it, the family name.
                const label = labelOf(h)
                return {
                  value: String(h.household_cm_id),
                  label: `${String(h.chip)} · ${label === null ? h.family_name : labelWords(label)}`,
                }
              }),
              { value: 'other', label: 'Another household…' },
            ]}
          />
        </EditorField>
        <EditorField label="Share" htmlFor={`${ids}share`}>
          <input
            id={`${ids}share`}
            aria-label="Share"
            type="text"
            inputMode="decimal"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className={`${HH_GRID_TEXT} text-right tabular-nums`}
          />
        </EditorField>
        <span className={HH_GRID_UNIT}>%</span>
        {/* Rule 14: a dependent choice is switched off, never hidden, until Another household… turns it on. */}
        <EditorField label="CampMinder id" off={household !== 'other'} htmlFor={`${ids}id`}>
          <input
            id={`${ids}id`}
            aria-label="Household id"
            type="text"
            inputMode="numeric"
            value={otherId}
            disabled={household !== 'other'}
            title={
              household === 'other'
                ? undefined
                : 'Pick Another household… to type its CampMinder id'
            }
            onChange={(event) => setOtherId(event.target.value)}
            className={HH_GRID_ID}
          />
        </EditorField>
        <span className="col-[3/-1]" />
        <ReasonInput value={reason} onChange={setReason} />
      </EditorGrid>
    </FormShell>
  )
}

/**
 * "Settle Session…" (main spec §9.1): one of the candidates intake recorded, named by the server on
 * the row (`GridRowOut.session_candidates`, set while the request is unmatched).
 */
export function SessionForm({
  request,
  onDone,
}: {
  request: ApiAidHouseholdRequest
  onDone: () => void
}) {
  const candidates = request.row.session_candidates ?? []
  if (candidates.length === 0) {
    return (
      <Note head="Settling the session" onBack={onDone}>
        No candidate sessions are recorded for this request.
      </Note>
    )
  }
  return (
    <SettleSessionForm
      requestId={request.row.request_id}
      candidates={candidates}
      onSaved={onDone}
      onCancel={onDone}
    />
  )
}

/**
 * Settle Session…'s form on any request, from the candidates the caller names: the household card's (SessionForm)
 * and Form intake's row (B4, owner 2026-12-08), which may open it on the session a chip asked for (`start`).
 */
export function SettleSessionForm({
  requestId,
  candidates,
  start = null,
  onSaved,
  onCancel,
  onWhite = true,
}: {
  requestId: string
  candidates: ReadonlyArray<{ readonly session_cm_id: number; readonly name: string }>
  start?: number | null
  /** After the save, with the session it settled on. */
  onSaved: (sessionCmId: number) => void
  onCancel: () => void
  onWhite?: boolean
}) {
  const resolve = useAidSessionResolve()
  const [session, setSession] = useState(
    start !== null && candidates.some((c) => c.session_cm_id === start) ? String(start) : ''
  )
  const [reason, setReason] = useState('')
  const { busy, error, attempt } = useSubmit()
  const submit = () =>
    attempt(() => {
      if (session === '') return 'Pick the session'
      if (reason.trim() === '') return REASON_REQUIRED
      const sessionCmId = Number(session)
      return () =>
        resolve
          .mutateAsync({ requestId, body: { session_cm_id: sessionCmId, reason: reason.trim() } })
          .then(() => onSaved(sessionCmId))
    })
  return (
    <FormShell
      head="Settling the session"
      submitLabel="Settle the Session"
      busy={busy}
      error={error}
      onSubmit={submit}
      onCancel={onCancel}
      onWhite={onWhite}
    >
      <EditorGrid columns={2}>
        <EditorField label="Session">
          <Picker
            label="Session"
            size="field"
            value={session}
            onChange={setSession}
            options={[
              { value: '', label: 'Pick a session' },
              ...candidates.map((candidate) => ({
                value: String(candidate.session_cm_id),
                label: candidate.name,
              })),
            ]}
          />
        </EditorField>
        <ReasonInput value={reason} onChange={setReason} />
      </EditorGrid>
    </FormShell>
  )
}

/** "Keep the Other Request…" (main spec §9.2): this request is the duplicate of the one kept. */
export function DuplicateForm({
  request,
  page,
  onDone,
}: {
  request: ApiAidHouseholdRequest
  page: ApiAidHouseholdPage
  onDone: () => void
}) {
  const application = useAidApplication(request.row.household_cm_id)
  const mark = useAidDuplicate()
  const onPage = duplicateSurvivors(page, request)
  // The holder intake named can be on another household's page (the second parent's request): offer
  // it too. The server checks it is active and the same camper, program and session.
  const holder = namedHolder(application.data, request.row.request_id)
  // Owner call 10-05 late: an option reads camper · session, never its raw id, which shows only to
  // tell apart two options that would otherwise read the same (as a household label's tie-break).
  const nameOf = (other: ApiAidHouseholdRequest) => `${camperOf(other)} · ${other.row.session_name}`
  // A holder on this page that the match above missed (the read can send a pending row's program as
  // null) is still named as the card it is; one on another page, in plain words until
  // duplicates_waiting names it.
  const holderHere = page.requests.find((other) => other.row.request_id === holder)
  const named = [
    ...onPage.map((other) => ({ id: other.row.request_id, label: nameOf(other) })),
    ...(holder !== '' && !onPage.some((other) => other.row.request_id === holder)
      ? [
          {
            id: holder,
            label:
              holderHere === undefined ? 'the request this one duplicates' : nameOf(holderHere),
          },
        ]
      : []),
  ]
  const options = named.map((option) =>
    named.filter((other) => other.label === option.label).length > 1
      ? { ...option, label: `${option.label} · ${option.id}` }
      : option
  )
  const [kept, setKept] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const { busy, error, attempt } = useSubmit()
  if (options.length === 0) {
    if (application.isLoading)
      return (
        <Note head="Keeping the other request" onBack={onDone}>
          Looking for the request to keep…
        </Note>
      )
    // The intake-named holder is only reachable through this read: a failure is not "nothing here".
    if (application.error) {
      return (
        <Note head="Keeping the other request" onBack={onDone}>
          Couldn&apos;t load the request this one duplicates.
        </Note>
      )
    }
    return (
      <Note head="Keeping the other request" onBack={onDone}>
        No other active request for this camper and session is on this page.
      </Note>
    )
  }
  // The kept request can leave the options on a refetch: send only one that is still offered.
  const keptNow = options.find((option) => option.id === (kept ?? options[0]?.id))?.id
  const submit = () =>
    attempt(() => {
      if (keptNow === undefined) return 'Pick the request to keep'
      if (reason.trim() === '') return REASON_REQUIRED
      return () =>
        mark
          .mutateAsync({
            requestId: request.row.request_id,
            body: { duplicate_of: keptNow, reason: reason.trim() },
          })
          .then(onDone)
    })
  return (
    <FormShell
      head="Keeping the other request"
      submitLabel="Mark as the Duplicate"
      busy={busy}
      error={error}
      onSubmit={submit}
      onCancel={onDone}
    >
      <EditorGrid columns={2}>
        <EditorField label="Keep">
          {/* A name picker (camper · session; owner 10-10): it fills its column and cuts only beyond it. */}
          <Picker
            label="Keep"
            size="field"
            fill
            value={keptNow ?? ''}
            onChange={setKept}
            options={[
              ...(keptNow === undefined ? [{ value: '', label: 'Pick a request' }] : []),
              ...options.map((option) => ({ value: option.id, label: option.label })),
            ]}
          />
        </EditorField>
        <ReasonInput value={reason} onChange={setReason} />
      </EditorGrid>
    </FormShell>
  )
}

/**
 * "Keep This Request…" on the request a pending duplicate names (item 11, owner ruling 10-05): keeping
 * this one marks the OTHER as the duplicate, the same write Keep the Other Request… makes from the
 * other card (POST /requests/{other}/duplicate, kept: this one), so its history and its gate are the
 * same. A reason, as there.
 */
export function KeepThisForm({
  request,
  otherId,
  otherName,
  onDone,
}: {
  request: ApiAidHouseholdRequest
  /** The pending twin, on this page or (named by #3031's duplicates_waiting) another. */
  otherId: string
  /** How staff read it: camper · session (+ its household's label when on another page). */
  otherName: string
  onDone: () => void
}) {
  const mark = useAidDuplicate()
  const [reason, setReason] = useState('')
  const { busy, error, attempt } = useSubmit()
  const submit = () =>
    attempt(() => {
      if (reason.trim() === '') return REASON_REQUIRED
      return () =>
        mark
          .mutateAsync({
            requestId: otherId,
            body: { duplicate_of: request.row.request_id, reason: reason.trim() },
          })
          .then(onDone)
    })
  return (
    <FormShell
      head="Keeping this request"
      submitLabel="Mark the Other as the Duplicate"
      busy={busy}
      error={error}
      onSubmit={submit}
      onCancel={onDone}
      side={`Marks the other request as the duplicate: ${otherName}`}
    >
      <EditorGrid columns={2}>
        <ReasonInput value={reason} onChange={setReason} />
      </EditorGrid>
    </FormShell>
  )
}

/**
 * "Number of People…" (owner pass 3, V6: staff never read "headcount") on a Family Camp request (main spec §8): the two counts and a typed reason. No reason
 * code (item 12, owner ruling 10-05): the server's is optional and staff don't need it, so none is
 * offered or sent.
 */
export function HeadcountForm({
  request,
  onDone,
}: {
  request: ApiAidHouseholdRequest
  onDone: () => void
}) {
  const application = useAidApplication(request.row.household_cm_id)
  const set = useAidHeadcount()
  const current = headcountOf(application.data, request.row.request_id)
  const [nonInfant, setNonInfant] = useState<string | null>(null)
  const [infant, setInfant] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const ids = useId()
  const { busy, error, attempt } = useSubmit()
  if (application.isLoading) {
    return (
      <Note head="Number of people" onBack={onDone}>
        Loading the number of people…
      </Note>
    )
  }
  // Fields over figures that never loaded would be typed blind.
  if (current === null) {
    return (
      <Note head="Number of people" onBack={onDone}>
        Couldn&apos;t load this request&apos;s number of people.
      </Note>
    )
  }
  // Until the person types, the fields show what the application holds.
  const shownNonInfant = nonInfant ?? String(current.nonInfant)
  const shownInfant = infant ?? String(current.infant)
  const submit = () =>
    attempt(() => {
      // The server's own limits (HeadcountSet): 0–50 and 0–20, and at least one person.
      const adults = parseCount(shownNonInfant, 50)
      const babies = parseCount(shownInfant, 20)
      if (adults.kind === 'invalid') return `Not infants: ${adults.reason}`
      if (babies.kind === 'invalid') return `Infants: ${babies.reason}`
      if (adults.value + babies.value === 0) return 'A family needs at least one person'
      if (reason.trim() === '') return REASON_REQUIRED
      return () =>
        set
          .mutateAsync({
            requestId: request.row.request_id,
            body: {
              non_infant: adults.value,
              infant: babies.value,
              source: 'override',
              reason: reason.trim(),
            },
          })
          .then(onDone)
    })
  return (
    <FormShell
      head="Number of people"
      submitLabel="Set the Number of People"
      busy={busy}
      error={error}
      onSubmit={submit}
      onCancel={onDone}
    >
      <EditorGrid>
        <EditorField label="Not infants" htmlFor={`${ids}adults`}>
          <input
            id={`${ids}adults`}
            aria-label="Not infants"
            type="text"
            inputMode="numeric"
            value={shownNonInfant}
            onChange={(event) => setNonInfant(event.target.value)}
            className={HH_GRID_NUMBER}
          />
        </EditorField>
        <EditorField label="Infants" htmlFor={`${ids}infants`}>
          <input
            id={`${ids}infants`}
            aria-label="Infants"
            type="text"
            inputMode="numeric"
            value={shownInfant}
            onChange={(event) => setInfant(event.target.value)}
            className={HH_GRID_NUMBER}
          />
        </EditorField>
        <ReasonInput value={reason} onChange={setReason} />
      </EditorGrid>
    </FormShell>
  )
}
