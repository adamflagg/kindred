import { Fragment, useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { Link } from 'react-router'

import { POOL_NEGATIVE_INK } from '../../../kit/moneyInk'
import { DataTable, type DataColumn, type TableCsvExtra } from '../../../kit/DataTable'
import type { AidView } from '../view/asOf'
import {
  KIT_LINK_CELL,
  KIT_LINK_SM,
  KIT_OK_INK,
  KIT_PANEL,
  KIT_PMETA,
  KIT_POPEN_META,
} from '../../../kit/tokens'
import { programLabel } from '../requests/programLabel'
import { formatShortDate } from '../../../kit/dates'
import { Money } from '../../../kit/MoneyText'
import { HouseholdLinkChip } from '../../../kit/NameChips'
import { NameWithChip } from '../../../kit/NameChips'
import { FormSourceMark } from '../marks/RequestMarks'
import { StatusPill } from '../../../kit/Pills'
import { RegStatusMark } from '../../../kit/RegStatusMark'
import { actionColumn, type RowActionSpec } from '../../../kit/RowAction'
import { SessionChip } from '../../../kit/SessionChip'
import { formatExactMoney, formatMoney } from '../../../kit/money'
import { AdultFormPanels, type OnFormFix } from './AdultFormPanels'
import {
  andList,
  askedWeekend,
  becameFlag,
  formChangeToReview,
  gridAmberAid,
  gridFooterWords,
  responseAsked,
  responseBecame,
  responseCamper,
  responseNoRequestLine,
  type IntakeGridRow,
  type RowForm,
} from './adultFormModel'
import {
  amberAid,
  answerProgram,
  askedTitle,
  becameSession,
  camperLabel,
  campDayOf,
  fullName,
  householdHref,
  INTAKE_WORDS,
  tinyName,
  formEvidence,
  whyWords,
  type SessionIndex,
} from './intakeModel'
import {
  freeChoices,
  onFormLines,
  responseTodo,
  sessionLines,
  todoParts,
  todoText,
  type SessionLine,
  type TodoPart,
} from './sessionsAndTodo'
import type { FormIntakeRowOut, FormResponseOut } from './intakeTypes'
import { chipFix, type RowFix } from './rowFixes'

const MUTED = 'text-muted-foreground'
const AMBER = POOL_NEGATIVE_INK
const rowKey = (r: IntakeGridRow) => r.key
/** The adult aid form's mark in On the aid form (K1 a): its title says which form it is. */
const ADULT_FORM_TITLE =
  "The adult aid form: the Google form adults fill in for Family Camp and Adult Weekends. It prices that adult's own request."

/** What a linked form's own two buttons open (casework): Link to Someone Else… or Ignore…, on that row's form. */
export type FormFixOf = (row: IntakeGridRow, ...fix: Parameters<OnFormFix>) => void

/** The footnote marks on On the aid form, Sessions and CampMinder aid (the registry's surface `requests-form-intake`). */
export interface IntakeMarks {
  readonly asked?: { readonly n: number; readonly title?: string | undefined } | undefined
  readonly became?: { readonly n: number; readonly title?: string | undefined } | undefined
  readonly campminder?: { readonly n: number; readonly title?: string | undefined } | undefined
}

/**
 * What one row's action column offers (casework only). B4: a camper row's fixes as main buttons (Add a Request…,
 * Cancel Request…, Give a Reason…, Settle Session…), then the quiet Mark Reviewed; on a response no person holds,
 * Link… · Ignore… (Link… alone on an ignored one).
 */
export type RowActionOf = (row: IntakeGridRow) => RowActionSpec | readonly RowActionSpec[] | null

/** B4: a session chip's click, with the fix it opens (rowFixes.chipFix); null draws plain words (no casework). */
export type ChipOf = ((row: FormIntakeRowOut, fix: RowFix) => void) | null

function camperTitle(row: FormIntakeRowOut): string {
  if (row.person_cm_id === 0) return `Household request: ${row.household_label ?? ''}`
  return `${camperLabel(row)} · ${row.household_cm_id > 0 ? `household ${row.household_label ?? ''}` : 'no household'}`
}

function CamperCell({ row, view }: { row: FormIntakeRowOut; view: AidView }) {
  const href = row.household_cm_id > 0 ? householdHref(view, row.household_cm_id) : null
  if (row.person_cm_id === 0)
    return href === null ? (
      <span>⌂ {row.household_label}</span>
    ) : (
      <Link to={href} className={KIT_LINK_CELL}>
        ⌂ {row.household_label}
      </Link>
    )
  const name =
    href === null ? (
      <span>{row.camper_name}</span>
    ) : (
      <Link to={href} className={KIT_LINK_CELL}>
        {row.camper_name}
      </Link>
    )
  return (
    <NameWithChip
      name={name}
      chip={
        <HouseholdLinkChip
          // No household: the kit's own "no household" words, not an empty label.
          label={href === null ? undefined : row.household_label}
          href={href}
          title={href === null ? undefined : `Open the ${row.household_label ?? ''} household`}
        />
      }
    />
  )
}

/** A session line's request word (B4: a family request in forest ink, ruling 6; CampMinder's cancellation muted). */
const REQUEST_WORD: Readonly<Record<SessionLine['request'], { words: string; ink: string }>> = {
  request: { words: 'request', ink: KIT_OK_INK },
  family: { words: 'family request', ink: KIT_OK_INK },
  unclear: { words: 'unclear', ink: AMBER },
  none: { words: 'no request', ink: AMBER },
  cancelled: { words: 'cancelled', ink: MUTED },
}

/**
 * Sessions (B3): one line per session, its CampMinder mark, its tiny name, then request or no request. B4 (rule 30):
 * for casework the words are a chip that opens the session's fix (tinted) or its request (plain).
 */
function SessionsCell({
  row,
  names,
  programs,
  onChip,
}: {
  row: FormIntakeRowOut
  names: SessionIndex
  programs: Readonly<Record<string, string>>
  onChip: ChipOf
}) {
  const lines = sessionLines(row, names)
  if (lines.length === 0) {
    // Enrolled in nothing: say why there is no request ("registered, not enrolled"), muted, its whole words titled.
    const why = whyWords(row, names, programs)
    return why === null ? (
      DASH
    ) : (
      <span className={MUTED} title={why.long}>
        {why.short}
      </span>
    )
  }
  return (
    <span className="flex flex-col gap-[3px]">
      {lines.map((l) => {
        const word = REQUEST_WORD[l.request]
        const chip = onChip === null ? null : chipFix(row, l, names)
        return (
          <span
            key={l.session_cm_id}
            data-session-line=""
            title={l.title}
            className="flex items-baseline gap-[6px]"
          >
            <span className="shrink-0">
              <RegStatusMark status={l.mark} title={l.title} />
            </span>
            <span>
              <SessionChip
                title={l.title}
                fix={chip?.tint ?? undefined}
                onClick={chip === null || onChip === null ? undefined : () => onChip(row, chip.fix)}
              >
                <span className="mr-[6px] font-semibold">{l.name}</span>
                <span className={`font-semibold ${word.ink}`}>{word.words}</span>
              </SessionChip>
              {l.note !== null && (
                <>
                  <span className={MUTED}> · </span>
                  <span className={l.noteAmber ? `${AMBER} cursor-help` : MUTED} title={l.title}>
                    {l.note}
                  </span>
                </>
              )}
            </span>
          </span>
        )
      })}
    </span>
  )
}

/**
 * What to do (B3): one plain sentence per thing to do, the amounts staff act on in bold. Empty when nothing is. B4: a
 * sentence that sends staff to the household ends with its "Open household ›" link.
 */
function TodoCell({
  parts,
  row,
  view,
}: {
  parts: readonly TodoPart[]
  row: FormIntakeRowOut
  view: AidView
}) {
  return (
    <span>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          <span key={i}>{p}</span>
        ) : 'bold' in p ? (
          <b key={i}>{p.bold}</b>
        ) : row.household_cm_id > 0 ? (
          <span key={i}>
            {' '}
            <Link to={householdHref(view, row.household_cm_id)} className={KIT_LINK_SM}>
              {p.household}
            </Link>
          </span>
        ) : null
      )}
    </span>
  )
}

const sessionsText = (row: FormIntakeRowOut, names: SessionIndex): string =>
  sessionLines(row, names)
    .map(
      (l) => `${l.name} ${REQUEST_WORD[l.request].words}${l.note === null ? '' : ` · ${l.note}`}`
    )
    .join(' · ')

function campminderTitle(row: FormIntakeRowOut, names: SessionIndex): string {
  const aid = row.campminder_aid ?? []
  if (aid.length === 0) return 'No camp aid posted in CampMinder for this family and session'
  return aid
    .map((a) => {
      const where =
        a.session_cm_id > 0
          ? fullName(a.session_cm_id, names)
          : 'a session the dashboard cannot tell'
      return a.on_request
        ? `${formatExactMoney(a.amount)} of camp aid posted on the ${where} request`
        : `CampMinder posted ${formatExactMoney(a.amount)} of camp aid on this family's ${where}${a.posted_on ? ` (${formatShortDate(a.posted_on)})` : ''}, and no request holds it. Shown, never counted, as Season's "CampMinder aid on no request".`
    })
    .join(' · ')
}

const allAid = (row: FormIntakeRowOut) =>
  (row.campminder_aid ?? []).reduce((sum, a) => sum + Math.round(a.amount * 100), 0) / 100

/** "Adult aid form filed Nov 5", or every day one came: "Adult aid forms filed Nov 4 and Nov 12". A deleted one's
 * day only when no live one is left, as its answer is off the row. */
function filedWords(responses: readonly FormResponseOut[]): string {
  const live = responses.filter((r) => r.form_status !== 'deleted')
  const said = live.length > 0 ? live : responses
  const days = said
    .map((r) => r.submitted_at ?? '')
    .filter((at) => at !== '')
    .sort()
    .map(campDayOf)
  return `Adult aid ${said.length > 1 ? 'forms' : 'form'} filed${days.length === 0 ? '' : ` ${andList([...new Set(days)])}`}`
}

/** The opened row: its evidence on two lines (as Requests' detail line), then the editor open on it, if any. */
function IntakeDetail({
  row,
  forms,
  names,
  programs,
  view,
  editor,
  onFormFix,
  editedForm,
}: {
  row: FormIntakeRowOut
  /** The adult's aid forms: each one's three panels follow the evidence. */
  forms: readonly RowForm[]
  names: SessionIndex
  programs: Readonly<Record<string, string>>
  view: AidView
  editor: ReactNode
  onFormFix: OnFormFix | null
  /** The form the open editor is for: it opens under that form's panels, not under the last ones. */
  editedForm: string | null
}) {
  const reg = row.registration_ask ?? null
  const evidence: ReactNode[] = []
  const shown = formEvidence(row, programs)
  // The adult aid form's answers say so, with the day it was filed (mock v2 steps 3–4, 15); CampMinder's keep theirs.
  const adult = (row.answers ?? []).filter((a) => a.form_source === 'google_form')
  const campminder = (row.answers ?? []).filter((a) => a.form_source !== 'google_form')
  // A decided request whose response is gone (deleted in Google, or unlinked) has no answers left, yet its row still
  // reads as the adult aid form it was decided on, with the flag (mock v2 step 3), never "no aid form".
  const gone = adult.length === 0 && (forms.length > 0 || formChangeToReview(row) !== undefined)
  if (shown.noForm !== null && !gone) evidence.push(shown.noForm)
  if (gone) {
    const flag = (row.became ?? []).map(becameFlag).find((f) => f !== null) ?? null
    evidence.push(
      <>
        {forms.length === 0 && 'Adult aid form'}
        {forms.map(({ response }, i) => (
          <span key={response.response_id}>
            {`${i > 0 ? ' · ' : ''}${filedWords([response])} · ${programLabel(programs, response.program_key ?? '')} “${response.program_choice ?? ''}” `}
            <b>{response.ask == null ? 'ask unknown' : formatMoney(response.ask)}</b>
          </span>
        ))}
        {flag !== null && <span className={AMBER} title={flag.title}>{` · ⚠ ${flag.words}`}</span>}
      </>
    )
  }
  if (adult.length > 0) {
    const flag = (row.became ?? []).map(becameFlag).find((f) => f !== null) ?? null
    evidence.push(
      <>
        {filedWords(forms.map((f) => f.response))}
        {adult.map((a) => (
          <span key={`${a.program_key}:${a.option_text}`}>
            {` · ${answerProgram(a, names, programs)} “${a.option_text}” `}
            <b>{formatMoney(a.ask)}</b>
          </span>
        ))}
        {flag !== null && <span className={AMBER} title={flag.title}>{` · ⚠ ${flag.words}`}</span>}
      </>
    )
  }
  if (shown.filed && (campminder.length > 0 || adult.length === 0)) {
    const answers = campminder
    evidence.push(
      <>
        {/* Per camper (owner 2026-12-09): with no answer of their own, the filing is the household's, not theirs. */}
        {answers.length === 0 ? "Household's aid form filed" : 'Aid form filed'}
        {answers.length === 0
          ? row.on_family_form === true
            ? " · Family Camp is the family's"
            : ' · this camper has none of their own'
          : answers.map((a) => (
              <span key={`${a.program_key}:${a.option_text}`}>
                {` · ${answerProgram(a, names, programs)} “${(a.named_session_cm_id ?? 0) > 0 ? fullName(a.named_session_cm_id ?? 0, names) : a.option_text}” `}
                <b>{formatMoney(a.ask)}</b>
              </span>
            ))}
      </>
    )
  }
  if (reg !== null)
    evidence.push(
      <>
        Registration ask <b>{formatMoney(reg.amount)}</b>
        {reg.on ? ` · ${formatShortDate(reg.on)}` : ''}
      </>
    )
  for (const a of row.campminder_aid ?? [])
    if (!a.on_request)
      evidence.push(
        <span className={AMBER}>
          CampMinder aid <b>{formatExactMoney(a.amount)}</b>
          {a.session_cm_id > 0 ? ` on ${tinyName(a.session_cm_id, names)}` : ''}
          {a.posted_on ? ` (${formatShortDate(a.posted_on)})` : ''}, no request holds it
        </span>
      )
  const href = row.household_cm_id > 0 ? householdHref(view, row.household_cm_id) : null
  const unclear = (row.became ?? []).some(
    (b) =>
      b.status === 'session_unclear' &&
      ((b.candidate_session_cm_ids ?? []).length === 0 || freeChoices(row, b).length > 0)
  )
  const next =
    href === null ? (
      <span className={MUTED}>Fix the household in CampMinder</span>
    ) : (
      <Link to={href} className={KIT_LINK_SM} data-aid-step="">
        {unclear ? 'Settle Session… on the household ›' : 'Open the household ›'}
      </Link>
    )
  const requests = (row.became ?? []).map((b) => {
    const source =
      b.origin === 'added'
        ? `added by ${b.added_by ? INTAKE_WORDS.who(b.added_by) : 'staff'}${b.added_at ? `, ${INTAKE_WORDS.day(b.added_at)}` : ''}${b.round1_posted != null ? `; Round 1 ${formatExactMoney(b.round1_posted)} posted` : ''}`
        : b.origin === 'match'
          ? "from CampMinder's match"
          : b.status === 'withdrawn'
            ? 'withdrawn'
            : b.status === 'cancelled'
              ? 'cancelled'
              : b.form_source === 'google_form'
                ? 'from the adult aid form'
                : 'from the form'
    return `${becameSession(b, names)} (${source})`
  })
  // A form taken off its person (Link to Someone Else…, Ignore…) leaves the row far shorter, and the list was often
  // scrolled down to the editor: the row's own line comes back, so what it says now is in sight.
  const detail = useRef<HTMLDivElement>(null)
  const heldForms = useRef(forms.length)
  useLayoutEffect(() => {
    if (forms.length < heldForms.current)
      detail.current
        ?.closest('[data-aid-detail]')
        ?.previousElementSibling?.scrollIntoView({ block: 'nearest' })
    heldForms.current = forms.length
  }, [forms.length])
  const editing = (form: RowForm) =>
    editedForm !== null &&
    [form.response.response_id, form.flagged?.response_id].includes(editedForm)
  return (
    <div ref={detail} className="flex flex-col gap-1">
      <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 ${KIT_PANEL}`}>
        <span>
          {evidence.map((e, i) => (
            <span key={i}>
              {i > 0 ? ' · ' : ''}
              {e}
            </span>
          ))}
        </span>
        <span className={KIT_PMETA}>{next}</span>
      </div>
      <div className={KIT_POPEN_META}>
        {requests.length === 0 ? 'No requests' : `Requests: ${requests.join(' · ')}`}
        {href === null ? (
          ' · no household'
        ) : (
          <>
            {' · '}
            <Link to={href} className={KIT_LINK_SM}>
              ⌂ {row.household_label} ›
            </Link>
          </>
        )}
      </div>
      {forms.map((form) => (
        <Fragment key={form.response.response_id}>
          <AdultFormPanels
            response={form.response}
            year={view.year}
            names={names}
            change={form.change}
            flagged={form.flagged}
            weekend={forms.length > 1 ? askedWeekend(form.response, names) : ''}
            onFix={onFormFix}
          />
          {editing(form) && editor}
        </Fragment>
      ))}
      {!forms.some(editing) && editor}
    </div>
  )
}

/**
 * A response no person holds, opened (mock v2 steps 6–12, 17–19): what it asked, that no request is made until it is
 * linked (or who ignored it), then its three panels and the editor Link… or Ignore… opened.
 */
function ResponseDetail({
  response,
  names,
  programs,
  year,
  editor,
}: {
  response: FormResponseOut
  names: SessionIndex
  programs: Readonly<Record<string, string>>
  year: number
  editor: ReactNode
}) {
  const ignored = response.match_status === 'ignored'
  return (
    <div className="flex flex-col gap-1">
      <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 ${KIT_PANEL}`}>
        <span>
          {`Adult aid form filed${response.submitted_at ? ` ${campDayOf(response.submitted_at)}` : ''} · ${programLabel(programs, response.program_key ?? '')} “${response.program_choice ?? ''}” `}
          <b>{response.ask == null ? 'ask unknown' : formatMoney(response.ask)}</b>
        </span>
        <span className={`${KIT_PMETA} ${MUTED}`}>
          {ignored ? 'Link… on the row undoes it' : 'Link… or Ignore… on the row'}
        </span>
      </div>
      <div className={KIT_POPEN_META}>{responseNoRequestLine(response, year)}</div>
      <AdultFormPanels response={response} year={year} names={names} />
      {editor}
    </div>
  )
}

const CSV_EXTRA: ReadonlyArray<TableCsvExtra<IntakeGridRow>> = [
  { header: 'Household', value: (r) => (r.kind === 'row' ? (r.row.household_label ?? '') : '') },
  {
    header: 'CampMinder aid on no request',
    value: (r) => (gridAmberAid(r) > 0 ? gridAmberAid(r).toFixed(2) : ''),
  },
]

/** On the aid form, as text: the adult responses' asks, else the row's own answers. */
function askedText(
  g: IntakeGridRow,
  names: SessionIndex,
  programs: Readonly<Record<string, string>>,
  money: typeof formatMoney = formatMoney
): string {
  const asked = askedByResponses(g)
  return g.kind === 'response' || asked.length > 0
    ? asked.map((r) => responseAsked(r, names, programs, money).main).join('; ')
    : onFormLines(g.row, names, programs, money)
        .map((l) => l.text)
        .join('; ')
}

const DASH = <span className={MUTED}>—</span>

/** The Camper cell of a response no person holds: the typed name in quotes, a dashed "not linked" chip. */
function ResponseCamperCell({ response, year }: { response: FormResponseOut; year: number }) {
  const c = responseCamper(response, year)
  return (
    <NameWithChip
      name={<span>{c.name}</span>}
      chip={<HouseholdLinkChip label={c.chip} href={null} title={c.chipTitle} />}
    />
  )
}

function ResponseAskedCell({
  response,
  names,
  programs,
}: {
  response: FormResponseOut
  names: SessionIndex
  programs: Readonly<Record<string, string>>
}) {
  return (
    <span className="block">
      <span className="mr-[5px] align-[1px]">
        <FormSourceMark source="google_form" title={ADULT_FORM_TITLE} />
      </span>
      {responseAsked(response, names, programs).main}
    </span>
  )
}

/** What a response asked for: one no person holds, or those of a row whose answers are gone (deleted in Google or
 * unlinked), which still reads as what its forms asked. Empty on a row that has its answers. */
const askedByResponses = (r: IntakeGridRow): readonly FormResponseOut[] => {
  if (r.kind === 'response') return [r.response]
  return (r.row.answers ?? []).length === 0 ? r.forms.map((f) => f.response) : []
}

/** Each column's reading of a grid row: a Form intake row as ever, or a response no person holds. */
const onRow =
  <T,>(row: (r: FormIntakeRowOut) => T, response: (r: FormResponseOut) => T) =>
  (r: IntakeGridRow): T =>
    r.kind === 'row' ? row(r.row) : response(r.response)

/**
 * Form intake's one grid (spec 71 §2.4; the mock's `grid`): Camper · On the aid form · Sessions · What to do · CampMinder aid,
 * and for casework the row's own action (design rule 20). A row opens onto its evidence; the editor `editorOf` gives
 * it (a B4 fix, Link…, Ignore…) sits in its detail line. Kept rows (rule 22) are drawn but never counted.
 */
export function IntakeTable({
  rows,
  kept,
  names,
  programs,
  view,
  marks,
  actionOf,
  onChip = null,
  highlighted,
  onHighlight,
  editorOf,
  onFormFix = null,
  editedForm = null,
  csvFilename,
  emptyText,
  toolbarLead,
  toolbarStatus,
  toolbarActions,
  belowToolbar,
  bandRow,
  closed = false,
}: {
  rows: readonly IntakeGridRow[]
  kept: ReadonlySet<string>
  names: SessionIndex
  programs: Readonly<Record<string, string>>
  view: AidView
  marks: IntakeMarks
  /** Null: no action column (no casework). */
  actionOf: RowActionOf | null
  /** B4: a session chip's click (casework only); null draws the sessions as plain words. */
  onChip?: ChipOf
  highlighted: string | null
  onHighlight: (key: string | null) => void
  /** The editor a row's action or session chip opened, drawn in its detail line; null for none. */
  editorOf: (row: IntakeGridRow) => ReactNode
  /** A linked form's own two buttons (casework only); null draws neither. */
  onFormFix?: FormFixOf | null
  /** The linked form (its response id) the open editor is for. */
  editedForm?: string | null
  csvFilename: string
  emptyText: (searching: boolean) => string
  toolbarLead: ReactNode
  toolbarStatus: ReactNode
  toolbarActions: ReactNode
  belowToolbar: ReactNode
  /** A fact for every row in view: the refused Google read (mock v2 callout 4). */
  bandRow?:
    | { readonly tone: 'warn' | 'group'; readonly content: ReactNode; readonly title?: string }
    | undefined
  /** CLOSED-SEASONS-DONE: a closed season's CampMinder aid in plain ink. Amber meant "needs a request", and no
   *  request will be made, so its footer sum (shown, never counted) goes too. */
  closed?: boolean
}) {
  const columns = useMemo((): Array<DataColumn<IntakeGridRow>> => {
    const cols: Array<DataColumn<IntakeGridRow>> = [
      {
        key: 'camper',
        header: 'Camper',
        // Adult aid form mock v2, callout 1: 300 → 282, giving Form asked the room for its chip.
        width: 240,
        // The search finds a camper by their own name (and, through searchExtra, their household's).
        searchable: true,
        value: onRow(camperLabel, (r) => responseCamper(r, view.year).name),
        title: onRow(camperTitle, (r) => responseCamper(r, view.year).title),
        render: onRow(
          (r) => <CamperCell row={r} view={view} />,
          (r) => <ResponseCamperCell response={r} year={view.year} />
        ),
      },
      {
        key: 'asked',
        header: 'On the aid form',
        width: 170,
        wrap: true,
        mark: marks.asked,
        value: (g) => askedText(g, names, programs),
        // The amounts are only in these words, so the file's keep their cents (D74: Download CSV stays exact).
        csv: (g) => askedText(g, names, programs, formatExactMoney),
        title: (g) => {
          const asked = askedByResponses(g)
          return g.kind === 'response' || asked.length > 0
            ? asked.map((r) => responseAsked(r, names, programs).title).join('; ')
            : askedTitle(g.row, names, programs)
        },
        render: (g) => {
          const asked = askedByResponses(g)
          if (g.kind === 'response' || asked.length > 0)
            return asked.map((r) => (
              <ResponseAskedCell
                key={r.response_id}
                response={r}
                names={names}
                programs={programs}
              />
            ))
          const adult = (g.row.answers ?? []).some((a) => a.form_source === 'google_form')
          return (
            <span className="flex flex-col">
              {onFormLines(g.row, names, programs).map((l, i) => (
                <span key={i} className={l.muted ? MUTED : undefined}>
                  {/* The adult aid form's mark sits before its words (design-language §6). */}
                  {adult && i === 0 && (
                    <span className="mr-[5px] align-[1px]">
                      <FormSourceMark source="google_form" title={ADULT_FORM_TITLE} />
                    </span>
                  )}
                  <span>{l.text}</span>
                </span>
              ))}
            </span>
          )
        },
      },
      {
        key: 'sessions',
        header: 'Sessions',
        width: 230,
        wrap: true,
        mark: marks.became,
        value: onRow(
          (r) => sessionsText(r, names),
          (r) => {
            const b = responseBecame(r, names, view.year)
            return `${b.words} · ${b.why}`
          }
        ),
        title: onRow(
          (r) =>
            sessionLines(r, names)
              .map((l) => l.title)
              .join(' '),
          (r) => responseBecame(r, names, view.year).title
        ),
        render: onRow(
          (r) => <SessionsCell row={r} names={names} programs={programs} onChip={onChip} />,
          (r) => {
            const b = responseBecame(r, names, view.year)
            return (
              <span>
                <StatusPill tone={b.tone} title={b.title}>
                  {b.words}
                </StatusPill>{' '}
                <span className={MUTED}>{b.why}</span>
              </span>
            )
          }
        ),
      },
      {
        key: 'todo',
        header: 'What to do',
        flex: true,
        wrap: true,
        value: onRow(
          (r) => todoText(r, names, programs, closed),
          (r) => responseTodo(r, names)
        ),
        csv: onRow(
          (r) => todoText(r, names, programs, closed, formatExactMoney),
          (r) => responseTodo(r, names)
        ),
        render: onRow(
          (r) => <TodoCell parts={todoParts(r, names, programs, closed)} row={r} view={view} />,
          (r) => <span>{responseTodo(r, names)}</span>
        ),
      },
      {
        key: 'campminder',
        header: 'CampMinder aid',
        // The word, its note number, and the sort arrow 3px clear of the line
        width: 122,
        align: 'right',
        // To the cent: staff match it to CampMinder. The asks beside it are the family's own, in whole dollars.
        totalFormat: 'exact-money',
        mark: marks.campminder,
        value: onRow(
          (r) => ((r.campminder_aid ?? []).length === 0 ? null : allAid(r)),
          () => null
        ),
        csv: onRow(
          (r) => ((r.campminder_aid ?? []).length === 0 ? '' : allAid(r).toFixed(2)),
          () => ''
        ),
        title: onRow(
          (r) => campminderTitle(r, names),
          () => 'No person yet, so no CampMinder aid to show'
        ),
        render: onRow(
          (r) =>
            (r.campminder_aid ?? []).length === 0 ? (
              DASH
            ) : amberAid(r) > 0 && !closed ? (
              <Money exact value={amberAid(r)} className={AMBER} />
            ) : (
              <Money exact value={allAid(r)} />
            ),
          () => DASH
        ),
        // The footer sums only the amber money: CampMinder aid on no request in this list (shown, never counted).
        total: (list) => {
          if (closed) return null
          const sum = list.reduce((s, r) => s + Math.round(gridAmberAid(r) * 100), 0) / 100
          return sum > 0 ? sum : null
        },
        ...(closed ? {} : { totalClassName: AMBER }),
        footerTitle: (list) => {
          if (closed) return undefined
          const sum = list.reduce((s, r) => s + Math.round(gridAmberAid(r) * 100), 0) / 100
          return sum > 0
            ? `${formatExactMoney(sum)} of CampMinder aid on no request in this list: shown, never counted`
            : undefined
        },
      },
    ]
    if (actionOf !== null) cols.push(actionColumn<IntakeGridRow>({ width: 132, action: actionOf }))
    return cols
  }, [view, marks, names, programs, actionOf, onChip, closed])

  const searchExtra = useCallback(
    (r: IntakeGridRow) =>
      r.kind === 'row'
        ? [r.row.household_label ?? '', r.row.person_cm_id || null]
        : [r.response.name_typed ?? ''],
    []
  )
  const renderDetail = useCallback(
    (r: IntakeGridRow) =>
      r.kind === 'row' ? (
        <IntakeDetail
          row={r.row}
          forms={r.forms}
          names={names}
          programs={programs}
          view={view}
          editor={editorOf(r)}
          onFormFix={onFormFix === null ? null : (...fix) => onFormFix(r, ...fix)}
          editedForm={editedForm}
        />
      ) : (
        <ResponseDetail
          response={r.response}
          names={names}
          programs={programs}
          year={view.year}
          editor={editorOf(r)}
        />
      ),
    [names, programs, view, editorOf, onFormFix, editedForm]
  )

  return (
    <DataTable<IntakeGridRow>
      rows={rows}
      columns={columns}
      rowKey={rowKey}
      searchExtra={searchExtra}
      csvFilename={csvFilename}
      csvExtra={CSV_EXTRA}
      keptKeys={kept}
      highlighted={highlighted}
      onHighlight={onHighlight}
      renderDetail={renderDetail}
      arrowKeys
      nowrapHeaders
      // A long list sits in the Requests grid's window (§23), as tall as the screen leaves room for (owner 2026-12-23).
      // A short one has none: an opened row makes the page longer, where a window would cut it off.
      scrollBox={rows.length > 14}
      footerSpan={4}
      footerLabel={gridFooterWords}
      footerTitle={gridFooterWords}
      emptyText={emptyText}
      searchPlaceholder="Find a camper…"
      searchWidth={150}
      toolbarLead={toolbarLead}
      toolbarStatus={toolbarStatus}
      toolbarActions={toolbarActions}
      belowToolbar={belowToolbar}
      bandRow={bandRow}
    />
  )
}
