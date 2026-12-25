import { ListChecks } from 'lucide-react'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'

import { QueryGuard } from '../../kit/QueryGuard'
import { AddRequestEditor } from '../../components/camperships/intake/AddRequestEditor'
import {
  formChangeToReview,
  gridCounts,
  gridRows,
  GRID_SEGMENTS,
  inGridChip,
  inGridSegment,
  lastReadWords,
  linkedWords,
  PULLED_WORDS,
  readGridSegment,
  refusedBand,
  type GridSegment,
  type IntakeGridRow,
} from '../../components/camperships/intake/adultFormModel'
import {
  formFixes,
  ignoredStatus,
  unlinkedWords,
  type Holder,
} from '../../components/camperships/intake/linkedForm'
import { FindUnlistedPanel } from '../../components/camperships/intake/FindUnlistedPanel'
import { IgnoreResponseEditor } from '../../components/camperships/intake/IgnoreResponseEditor'
import { LinkResponsePanel } from '../../components/camperships/intake/LinkResponsePanel'
import { CheckRequestEditor } from '../../components/camperships/intake/CheckRequestEditor'
import { OpenedEditor } from '../../components/camperships/intake/OpenedEditor'
import {
  IntakeTable,
  type ChipOf,
  type FormFixOf,
  type IntakeMarks,
  type RowActionOf,
} from '../../components/camperships/intake/IntakeTable'
import {
  camperLabel,
  defaultSegment,
  fullName,
  sessionIndex,
  targetFromRow,
  tinyName,
  unreviewed,
  askChangedWords,
  type SessionIndex,
} from '../../components/camperships/intake/intakeModel'
import type {
  FormIntakeResponse,
  FormIntakeRowOut,
  FormResponseOut,
} from '../../components/camperships/intake/intakeTypes'
import { rowFixes, type FixKind, type RowFix } from '../../components/camperships/intake/rowFixes'
import { freeChoices } from '../../components/camperships/intake/sessionsAndTodo'
import { CancelForm } from '../../components/camperships/household/CancelForm'
import { SettleSessionForm } from '../../components/camperships/household/CaseworkForms'
import type { RowActionSpec } from '../../kit/RowAction'
import { aidHref, type AidAsOf, type AidView } from '../../components/camperships/view/asOf'
import { KIT_BTN2, KIT_LINK_SM, KIT_POPEN_META, KIT_SMALL } from '../../kit/tokens'
import { Segmented } from '../../kit/Segmented'
import { keepInView } from '../../kit/table'
import { FilterChip } from '../../kit/Toolbar'
import { useKeptRows } from '../../kit/useKeptRows'
import type { RequestsStatus } from '../../components/camperships/requests/requestsStatus'
import { StatusSlot } from '../../components/camperships/requests/StatusSlot'
import { AidDefinitionNotes } from '../../components/camperships/shell/AidDefinitionNotes'
import { BandLink } from '../../kit/PageBand'
import { AidPageBand } from '../../components/camperships/shell/AidPageBand'
import { PageHead } from '../../kit/PageHead'
import { Permission } from '../../constants/permissions'
import { useAidDefinitions } from '../../hooks/camperships/useAidDefinitions'
import { hasStatus } from '../../services/camperships/aidApi'
import {
  useAidIgnoreResponse,
  useAidLinkResponse,
  useAidPullForm,
  useAidReviewFormChange,
} from '../../hooks/camperships/useAidFormResponses'
import { useAidIntakeForms } from '../../hooks/camperships/useAidIntake'
import {
  useAidReopenGaps,
  useAidReviewAddition,
  useAidReviewGaps,
} from '../../hooks/camperships/useAidIntakeWrites'
import { useAidCancellation } from '../../hooks/camperships/useAidWrites'
import { useAidProgramNames } from '../../hooks/camperships/useAidProgramNames'
import { useAidSessionRecords } from '../../hooks/camperships/useAidSessionNames'
import { usePermissions } from '../../hooks/usePermissions'
import { useYear } from '../../hooks/useCurrentYear'

/** Form intake is today's: its reads take no as-of, so the band says live. */
const LIVE: AidAsOf = { kind: 'live' }
export const SURFACE = 'requests-form-intake'
const CHIP_TITLE =
  'You came from Season\'s "CampMinder aid on no request" line: this list shows only the families it counts. ✕ shows every row.'

/**
 * The editor a row's action (or a session chip) opened, by the grid row's key. B4: a fix names the request it works on
 * and the session it opened for (Add a Request… opens with that session picked; Settle Session… on it).
 */
interface Editing {
  readonly key: string
  readonly kind: 'link' | 'ignore' | FixKind
  readonly requestId?: string | undefined
  readonly sessionCmId?: number | null | undefined
  /** The linked adult aid form its own panel's button is for (its response id): a row can hold more than one. */
  readonly responseId?: string | undefined
}

/** A fix button's title: what it opens, in the row's words. */
function fixTitle(fix: RowFix, row: FormIntakeRowOut, names: SessionIndex): string {
  const who = camperLabel(row)
  const on = (sid: number | null) => (sid === null ? '' : fullName(sid, names))
  const request = (row.became ?? []).find((b) => b.request_id === fix.requestId)
  switch (fix.kind) {
    case 'check':
      return `Open ${who}'s ${on(fix.sessionCmId)} request, made from the amount entered at registration: Looks Right, or Correct…`
    case 'update':
      return request?.ask_changed
        ? `${askChangedWords(request.ask_changed)} Opens the request on the new amount: saving updates it and takes the row off Needs a look`
        : `Update ${who}'s ${on(fix.sessionCmId)} request to the amount the family entered`
    case 'cancel':
      return `${who} is no longer registered for ${on(fix.sessionCmId)}: cancel the request still open on it`
    case 'reason':
      return `CampMinder cancelled ${who}'s ${on(fix.sessionCmId)}: give its request the reason`
    case 'session':
      return `Pick which session ${who}'s request is for`
    case 'add':
      return `Add a request for ${who}: ${(row.gap_sessions ?? []).map((s) => fullName(s.session_cm_id, names)).join(' or ')}`
    default:
      return `Open ${who}'s request`
  }
}
const CSV_NAMES: Readonly<Record<GridSegment, string>> = {
  look: 'needs-a-look',
  link: 'responses-to-link',
  reg: 'registration-ask-only',
  all: 'all-forms',
}

const ok = (text: string): RequestsStatus => ({ text, title: text, tone: 'ok', dismiss: 'result' })
const warn = (text: string): RequestsStatus => ({
  text,
  title: text,
  tone: 'warn',
  dismiss: 'result',
})

function GrantsLine({ count, view }: { count: number; view: AidView }) {
  if (count === 0) return null
  return (
    <p className={`${KIT_SMALL} mt-1`}>
      {`${String(count)} outside ${count === 1 ? 'grant waits' : 'grants wait'} for a camper → `}
      <Link
        to={aidHref('/aid/money/to-place', view)}
        className={KIT_LINK_SM}
        title="Open Money › To place: the outside grants posted to a family that wait for a camper"
      >
        Money › To place
      </Link>
    </p>
  )
}

function IntakeBody({ data, view }: { data: FormIntakeResponse; view: AidView }) {
  const [params, setParams] = useSearchParams()
  // CLOSED-SEASONS-DONE (owner ruling NG-01): a closed season's forms are history. It opens on All forms (CSD-6),
  // offers no action and no Find a Camper Not Listed…, and draws CampMinder's aid in plain ink.
  const closed = data.season_done === true
  const segment = readGridSegment(params.get('show'), closed)
  const cmaidOnly = params.get('cmaid') === '1'
  const { hasPermission } = usePermissions()
  const canWork = hasPermission(Permission.FINANCIAL_AID_CASEWORK) && !closed
  const programs = useAidProgramNames()
  // Until the season's sessions are read, only the sessions on this list decide the names that would read the same.
  const season = useAidSessionRecords(view.year)
  const names = useMemo(
    () => sessionIndex(data.sessions, season?.values()),
    [data.sessions, season]
  )
  const definitions = useAidDefinitions(SURFACE)
  const { entries, numberOf } = definitions
  const marks = useMemo((): IntakeMarks => {
    const mark = (key: string) => {
      const n = numberOf(key)
      return n === null ? undefined : { n, title: entries.find((e) => e.key === key)?.text }
    }
    return {
      asked: mark('intake_form_asked'),
      became: mark('intake_became'),
      campminder: mark('intake_campminder_aid'),
    }
    // `numberOf` is rebuilt each render; `entries` changes exactly when it does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries])

  const [highlighted, setHighlighted] = useState<string | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [finding, setFinding] = useState(false)
  const [status, setStatus] = useState<RequestsStatus | null>(null)
  const { kept, keep } = useKeptRows(`${String(view.year)}:${segment}:${cmaidOnly ? 'cmaid' : ''}`)

  // Every Form intake row, then a row per live adult aid form response no person holds (mock v2).
  const grid = useMemo(
    () => gridRows(data.rows, data.form_responses ?? []),
    [data.rows, data.form_responses]
  )
  const chipped = useMemo(() => grid.filter((r) => inGridChip(r, cmaidOnly)), [grid, cmaidOnly])
  const shown = useMemo(
    () =>
      keepInView(
        chipped,
        (r) => inGridSegment(r, segment),
        kept,
        (r) => r.key
      ),
    [chipped, segment, kept]
  )
  const counts = useMemo(() => gridCounts(grid, cmaidOnly), [grid, cmaidOnly])
  const googleForm = data.google_form ?? null
  const lastRead = useMemo(() => lastReadWords(googleForm), [googleForm])
  const band = useMemo(() => refusedBand(googleForm), [googleForm])

  const setParam = (name: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (value === null) next.delete(name)
    else next.set(name, value)
    setParams(next, { replace: true })
  }
  const changeSegment = (value: GridSegment) => {
    setHighlighted(null)
    setEditing(null)
    setParam('show', value === defaultSegment(closed) ? null : value)
  }

  const review = useAidReviewAddition()
  const reviewGaps = useAidReviewGaps()
  const reopenGaps = useAidReopenGaps()
  const reviewChange = useAidReviewFormChange()
  const linkWrite = useAidLinkResponse()
  const ignoreWrite = useAidIgnoreResponse()
  const pull = useAidPullForm()
  const onHighlight = useCallback((key: string | null) => {
    setHighlighted(key)
    setEditing((now) => (now?.key === key ? now : null))
  }, [])
  const onAdded = useCallback(
    (row: FormIntakeRowOut, words: string) => {
      keep(row.key)
      setHighlighted(row.key)
      setEditing(null)
      setFinding(false)
      setStatus(ok(words))
    },
    [keep]
  )
  const onCancelEdit = useCallback(() => setEditing(null), [])
  const open = useCallback((key: string, kind: Editing['kind'], fix?: RowFix) => {
    setStatus(null)
    setFinding(false)
    setEditing({ key, kind, requestId: fix?.requestId, sessionCmId: fix?.sessionCmId })
  }, [])
  const onFormFix = useMemo(
    (): FormFixOf | null =>
      canWork
        ? (row, response, kind) => {
            setStatus(null)
            setFinding(false)
            setEditing({ key: row.key, kind, responseId: response.response_id })
          }
        : null,
    [canWork]
  )
  // B4: a session chip opens the same fix for its session. Its click reaches the grid row, which opens the row and
  // keeps an editing on the same key (onHighlight).
  const onChip = useMemo(
    (): ChipOf => (canWork ? (row, fix) => open(row.key, fix.kind, fix) : null),
    [canWork, open]
  )
  const cancellation = useAidCancellation()
  /** After a fix saved in place: the row stays in view, opened, with the toolbar's words. */
  const onFixed = useCallback(
    (row: FormIntakeRowOut, words: string) => {
      keep(row.key)
      setHighlighted(row.key)
      setEditing(null)
      setStatus(ok(words))
    },
    [keep]
  )

  const actionOf = useMemo((): RowActionOf | null => {
    if (!canWork) return null
    return (g) => {
      if (g.kind === 'response') {
        const r = g.response
        const link = {
          label: 'Link…',
          title: `Link “${r.name_typed ?? ''}”'s response to a registered person`,
          onClick: () => open(g.key, 'link'),
        }
        if (r.match_status === 'ignored')
          return { ...link, title: 'Link the ignored response to a person: it undoes the ignore' }
        if (r.to_link !== true) return null
        return [
          link,
          {
            label: 'Ignore…',
            title: `Ignore “${r.name_typed ?? ''}”'s response: a test, a duplicate or junk. Never matched again`,
            onClick: () => open(g.key, 'ignore'),
          },
        ]
      }
      const r = g.row
      // B4: the row's fixes are its main buttons (rule 29), Mark Reviewed the quiet one under them.
      // Reviewer F10: Add a Request… stays on a row with nothing left to do (a reviewed gap, a registration-only
      // row) so a request can still be added, but quiet: the forest button means "this needs doing".
      const reasons = new Set(r.look_reasons ?? [])
      const addNeeded = reasons.has('enrolled_no_request') || reasons.has('campminder_aid')
      const specs: RowActionSpec[] = rowFixes(r, names).map((f) => ({
        label: f.label,
        tone: f.kind === 'add' && !addNeeded ? 'quiet' : 'main',
        tag: f.tag,
        title: fixTitle(f, r, names),
        onClick: () => open(g.key, f.kind, f),
      }))
      const quiet = markReviewedOf(r) ?? gapReviewOf(r)
      if (quiet !== null) specs.push(quiet)
      return specs.length === 0 ? null : specs
    }
    /**
     * Owner 2026-12-08 (gap rows): an enrolled session no request holds takes Mark Reviewed, and Undo Reviewed puts it
     * back. Not where CampMinder aid sits on the gap: that money still needs its request (it stays amber).
     */
    function gapReviewOf(r: FormIntakeRowOut): RowActionSpec | null {
      if (r.can_add !== true) return null
      // Per camper (owner 2026-12-09): a gap no form of the row's own covers needs no look, so there is nothing to mark.
      const gaps = (r.gap_sessions ?? []).filter(
        (g) => g.campminder_amount == null && g.needs_look !== false
      )
      const open = gaps.filter((g) => g.reviewed !== true)
      const done = gaps.filter((g) => g.reviewed === true)
      const who = camperLabel(r)
      const where = (list: typeof gaps) =>
        list.map((g) => tinyName(g.session_cm_id, names)).join(' and ')
      const write = (hook: typeof reviewGaps, list: typeof gaps, words: string, failed: string) => {
        setEditing(null)
        hook
          .mutateAsync({
            year: view.year,
            householdCmId: r.household_cm_id,
            personCmId: r.person_cm_id,
            sessionCmIds: list.map((g) => g.session_cm_id),
          })
          .then(() => {
            keep(r.key)
            setStatus(ok(words))
          })
          .catch((caught: unknown) =>
            setStatus(warn(caught instanceof Error ? caught.message : failed))
          )
      }
      if (open.length > 0 && (r.look_reasons ?? []).includes('enrolled_no_request')) {
        const need = `${where(open)} ${open.length === 1 ? 'needs' : 'need'} no request`
        return {
          label: 'Mark Reviewed',
          tone: 'quiet',
          title: `${who}'s ${need}: the row leaves Needs a look until the camper drops and re-enrolls, a new amount is entered at registration, or a request is added on it`,
          disabled: reviewGaps.isPending,
          onClick: () =>
            write(
              reviewGaps,
              open,
              `✓ Marked reviewed: ${who}'s ${need}`,
              "Couldn't mark it reviewed"
            ),
        }
      }
      if (done.length === 0) return null
      const again = `${where(done)} ${done.length === 1 ? 'needs' : 'need'} a look again`
      return {
        label: 'Undo Reviewed',
        tone: 'quiet',
        title: `Undo Mark Reviewed: ${who}'s ${again}`,
        disabled: reopenGaps.isPending,
        onClick: () =>
          write(reopenGaps, done, `✓ Undone: ${who}'s ${again}`, "Couldn't undo Mark Reviewed"),
      }
    }
    function markReviewedOf(r: FormIntakeRowOut): RowActionSpec | null {
      const changed = formChangeToReview(r)
      if (changed !== undefined)
        return {
          label: 'Mark Reviewed',
          tone: 'quiet',
          title:
            changed.form_change?.kind !== 'deleted'
              ? 'A second response came after a decision: the request stays as it is, and it leaves Needs a look'
              : changed.form_change.cause === 'deleted_in_google'
                ? 'The response was deleted in Google: the request and its decisions stay as they are, and it leaves Needs a look'
                : 'The response is no longer linked to this request: the request and its decisions stay as they are, and it leaves Needs a look',
          disabled: reviewChange.isPending,
          onClick: () => {
            setEditing(null)
            reviewChange
              .mutateAsync({ year: view.year, requestId: changed.request_id })
              .then(() => {
                keep(r.key)
                setStatus(ok(`✓ Marked reviewed: ${camperLabel(r)}'s request stays as it is`))
              })
              .catch((caught: unknown) =>
                setStatus(
                  warn(caught instanceof Error ? caught.message : "Couldn't mark it reviewed")
                )
              )
          },
        }
      const rule = unreviewed(r)
      // Nothing to review on a request whose session is unsettled or that was left on a session: its fix is the work.
      if (
        rule === undefined ||
        rule.status === 'session_unclear' ||
        (r.left_sessions ?? []).some((l) => l.session_cm_id === rule.session_cm_id)
      )
        return null
      const askNow = rule.ask_changed ?? null
      return {
        label: 'Mark Reviewed',
        tone: 'quiet',
        title:
          askNow !== null && !askNow.reviewed
            ? `${askChangedWords(askNow)} Nothing changes the request on its own: update it if needed, then Mark Reviewed. It leaves Needs a look until the amount changes again`
            : 'The request made from the amount entered at registration is right: it leaves Needs a look',
        disabled: review.isPending,
        onClick: () => {
          setEditing(null)
          review
            .mutateAsync({ year: view.year, additionId: rule.addition_id ?? '' })
            .then(() => {
              keep(r.key)
              setStatus(
                ok(
                  `✓ Marked reviewed: ${camperLabel(r)}'s request from the amount entered at registration`
                )
              )
            })
            .catch((caught: unknown) =>
              setStatus(
                warn(caught instanceof Error ? caught.message : "Couldn't mark it reviewed")
              )
            )
        },
      }
    }
  }, [canWork, review, reviewChange, reviewGaps, reopenGaps, view.year, keep, names, open])

  /** B4: the fix a row's button (or chip) opened, in place under the row. */
  const rowEditor = useCallback(
    (row: FormIntakeRowOut, edit: Editing): ReactNode => {
      const who = camperLabel(row)
      const request = (row.became ?? []).find((b) => b.request_id === edit.requestId)
      const sid = edit.sessionCmId ?? null
      switch (edit.kind) {
        case 'add':
          return (
            <AddRequestEditor
              target={targetFromRow(row, sid)}
              names={names}
              onSaved={(words) => onAdded(row, words)}
              onCancel={onCancelEdit}
            />
          )
        case 'check':
        case 'update':
        case 'view':
          return request === undefined ? null : (
            <CheckRequestEditor
              row={row}
              request={request}
              names={names}
              view={view}
              mode={edit.kind}
              onSaved={(words) => onFixed(row, words)}
              onCancel={onCancelEdit}
            />
          )
        case 'cancel':
        case 'reason': {
          const requestId = edit.requestId ?? ''
          const session = sid === null ? '' : `${tinyName(sid, names)} `
          const cancelling = edit.kind === 'cancel'
          return (
            <CancelForm
              initial={null}
              head={cancelling ? 'Cancelling the request' : 'Giving a reason'}
              submitLabel={cancelling ? 'Cancel the Request' : 'Save the Reason'}
              onWhite={false}
              onCancel={onCancelEdit}
              onSubmit={(reason, note) =>
                cancellation
                  .mutateAsync({ requestId, body: { cancelled: true, reason, note } })
                  .then(() =>
                    onFixed(
                      row,
                      cancelling
                        ? `✓ Cancelled ${who}'s ${session}request`
                        : `✓ Reason given: ${who}'s ${session}request`
                    )
                  )
              }
            />
          )
        }
        case 'session':
          return request === undefined ? null : (
            <SettleSessionForm
              requestId={request.request_id}
              candidates={freeChoices(row, request).map((c) => ({
                session_cm_id: c,
                name: fullName(c, names),
              }))}
              start={sid}
              onWhite={false}
              onCancel={onCancelEdit}
              onSaved={(settled) =>
                onFixed(row, `✓ Settled: ${who}'s request is on ${fullName(settled, names)}`)
              }
            />
          )
        default:
          return null
      }
    },
    [names, view, onAdded, onFixed, onCancelEdit, cancellation]
  )

  /**
   * Link… or Ignore…: on a response no person holds (`held` null), or (owner 2026-12-23) on a form already linked, from
   * its own panel. That one comes off `held`, whose row stays in view, opened, with what became of the request.
   */
  const responseEditor = useCallback(
    (key: string, r: FormResponseOut, kind: Editing['kind'], held: Holder | null): ReactNode => {
      const taken = held === null ? '' : unlinkedWords(r, held.name, names)
      // Whatever this one had replaced is theirs again once the server's own read of the form lands.
      const repicks = held !== null && (r.superseded ?? []).length > 0
      if (kind === 'link')
        return (
          <LinkResponsePanel
            response={r}
            year={view.year}
            names={names}
            held={held}
            onCancel={onCancelEdit}
            onLink={(personCmId, requestSessions) =>
              linkWrite
                .mutateAsync({ year: view.year, id: r.id, personCmId, repicks })
                .catch((caught: unknown) => {
                  // PR 2 refuses a response that names no program (422): Ignore… is the way to clear it. A linked one
                  // names its program, so its refusal is about the person picked.
                  if (held === null && hasStatus(caught, 422) && caught instanceof Error)
                    throw new Error(
                      `${caught.message.replace(/\.$/, '')}. Ignore… on the row clears it.`
                    )
                  throw caught
                })
                .then(() => {
                  if (held !== null) keep(key)
                  setEditing(null)
                  if (held === null) setHighlighted(null)
                  setStatus(ok(`${linkedWords(r, requestSessions)}${taken}`))
                })
            }
          />
        )
      if (kind === 'ignore')
        return (
          <IgnoreResponseEditor
            response={r}
            year={view.year}
            held={held}
            onCancel={onCancelEdit}
            onIgnore={(body) =>
              ignoreWrite.mutateAsync({ year: view.year, id: r.id, body, repicks }).then(() => {
                keep(key)
                setEditing(null)
                setStatus(ok(`${ignoredStatus(r)}${taken}`))
              })
            }
          />
        )
      return null
    },
    [names, onCancelEdit, linkWrite, ignoreWrite, view.year, keep]
  )

  const openedIn = useCallback(
    (g: IntakeGridRow): ReactNode => {
      if (editing?.key !== g.key || !canWork) return null
      if (g.kind === 'response') return responseEditor(g.key, g.response, editing.kind, null)
      if (editing.responseId === undefined) return rowEditor(g.row, editing)
      // Gone once it is off this person (someone else's click, a fresh read): nothing left to edit here.
      const fix = g.forms
        .flatMap(formFixes)
        .find((f) => f.response.response_id === editing.responseId)
      return fix === undefined
        ? null
        : responseEditor(g.key, fix.response, editing.kind, { name: camperLabel(g.row), names })
    },
    [editing, canWork, names, rowEditor, responseEditor]
  )
  const editorOf = useCallback(
    (g: IntakeGridRow): ReactNode => {
      const opened = openedIn(g)
      if (editing === null || opened === null) return null
      // Keyed by what it works on: one fix can replace another in the same row, and an editor kept from the last one
      // would save that one's amount onto this request.
      return (
        <OpenedEditor
          key={`${editing.kind}:${editing.requestId ?? editing.responseId ?? ''}:${String(editing.sessionCmId ?? '')}`}
        >
          {opened}
        </OpenedEditor>
      )
    },
    [editing, openedIn]
  )

  const lead = (
    <>
      <Segmented<GridSegment>
        label="Show"
        value={segment}
        options={GRID_SEGMENTS.map((s) => ({ ...s, count: counts[s.value] }))}
        onChange={changeSegment}
      />
      {cmaidOnly && (
        <FilterChip title={CHIP_TITLE} onClear={() => setParam('cmaid', null)}>
          CampMinder aid on no request
        </FilterChip>
      )}
    </>
  )
  const actions = canWork ? (
    <>
      {googleForm !== null && (
        <button
          type="button"
          className={KIT_BTN2}
          disabled={pull.isPending}
          title="Read the adult aid form from Google now, rather than at the next hourly read"
          onClick={() => {
            setStatus(null)
            pull
              .mutateAsync({ year: view.year })
              .then(() => setStatus(ok(PULLED_WORDS)))
              .catch((caught: unknown) =>
                setStatus(
                  warn(
                    caught instanceof Error
                      ? caught.message
                      : "Couldn't start getting new forms from Google"
                  )
                )
              )
          }}
        >
          Pull Now
        </button>
      )}
      <button
        type="button"
        className={KIT_BTN2}
        disabled={finding}
        onClick={() => {
          setEditing(null)
          setFinding(true)
        }}
      >
        Find a Camper Not Listed…
      </button>
    </>
  ) : undefined
  // K4 a: the last read sits in the status slot beside Pull Now, until a result takes it.
  const shownStatus: RequestsStatus | null =
    status ??
    (lastRead === null ? null : { text: lastRead.text, title: lastRead.title, tone: lastRead.tone })

  return (
    <>
      <IntakeTable
        rows={shown}
        kept={kept}
        names={names}
        programs={programs}
        view={view}
        marks={marks}
        actionOf={actionOf}
        onChip={onChip}
        highlighted={highlighted}
        onHighlight={onHighlight}
        editorOf={editorOf}
        onFormFix={onFormFix}
        editedForm={editing?.responseId ?? null}
        csvFilename={`camperships-form-intake-${CSV_NAMES[segment]}${cmaidOnly ? '-campminder-aid' : ''}-${String(view.year)}.csv`}
        emptyText={(searching) =>
          searching
            ? 'No camper matches the search.'
            : segment === 'look'
              ? closed
                ? `Nothing needs a look. ${String(view.year)} is closed, so its forms show as history. All forms shows every row.`
                : 'Nothing needs a look. Every form became a request, or this list says why not. All forms shows every row.'
              : segment === 'link'
                ? 'No responses to link. Every adult aid form response found its person, or was ignored.'
                : 'No rows in this view.'
        }
        toolbarLead={lead}
        toolbarStatus={<StatusSlot status={shownStatus} onDismiss={() => setStatus(null)} />}
        toolbarActions={actions}
        closed={closed}
        bandRow={
          band === null
            ? undefined
            : {
                tone: 'warn',
                title: `${band.lead} ${band.meta}`,
                content: (
                  <>
                    {band.lead} <span className={`${KIT_POPEN_META} font-normal`}>{band.meta}</span>
                  </>
                ),
              }
        }
        belowToolbar={
          finding && canWork ? (
            <FindUnlistedPanel
              season={season}
              onAdded={onAdded}
              onClose={() => setFinding(false)}
            />
          ) : undefined
        }
      />
      <GrantsLine count={data.grants_waiting_for_camper} view={view} />
    </>
  )
}

/**
 * `/aid/requests/intake` (spec 71 §2.4; owner Q1-A to Q5-A): Requests › Form intake. Every aid form answer and
 * registration ask this season, the request it became or why not, and CampMinder's camp aid on the family. One read;
 * the filter (`?show=`) and Season's chip (`?cmaid=1`) live in the URL. Casework adds the requests the form never
 * named and marks rule-made ones reviewed.
 */
export default function AidFormIntakePage() {
  const year = useYear()
  const view = useMemo((): AidView => ({ year, asOf: LIVE }), [year])
  const forms = useAidIntakeForms()
  return (
    <div className="space-y-2.5">
      <PageHead
        band={
          <AidPageBand
            icon={ListChecks}
            title="Form intake"
            subtitle={`Requests · Season ${String(year)}`}
            asOf={LIVE}
            closed={forms.data?.season_done === true}
            stats={
              <BandLink to={aidHref('/aid/requests', view)} title="Back to the Requests pipeline">
                ‹ Requests
              </BandLink>
            }
          />
        }
      />
      <QueryGuard
        isLoading={forms.isLoading}
        // A failed background refetch keeps what loaded.
        error={forms.data ? null : forms.error}
        data={forms.data}
        label="Form intake"
      >
        {(data) => <IntakeBody data={data} view={view} />}
      </QueryGuard>
      <AidDefinitionNotes surface={SURFACE} boldTerm />
    </div>
  )
}
