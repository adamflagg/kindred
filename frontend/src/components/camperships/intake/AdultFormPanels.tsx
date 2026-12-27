import { KIT_PANEL_RULE, KIT_PHEAD, KIT_POPEN_TEXT } from '../../../kit/tokens'
import { RowAction } from '../../../kit/RowAction'
import { POOL_NEGATIVE_INK } from '../../../kit/moneyInk'
import {
  alsoLine,
  figureRows,
  matchEvidence,
  noteParts,
  PRICED_FIELDS,
  responseLines,
  signedLine,
  type Seg,
} from './adultFormModel'
import type { FormChangeOut, FormResponseOut } from './intakeTypes'
import { campDayOf, type SessionIndex } from './intakeModel'
import { formFixes, unlinkLine, type FormFix } from './linkedForm'

const MUTED = 'text-muted-foreground'
/**
 * The opened row's three panels (the mock's `.cf-detail .cf-open`): 5 : 4 : 5 under a dashed amber rule, divided by
 * the same rule, at the opened row's 12.5/18. The same grid as To place's opened row.
 */
const PANELS = `mt-[7px] grid grid-cols-[minmax(0,5fr)_minmax(0,4fr)_minmax(0,5fr)] border-t pt-[7px] ${KIT_POPEN_TEXT} ${KIT_PANEL_RULE}`
const LEFT = `flex min-w-0 flex-col items-start gap-0.5 pr-3.5`
const MIDDLE = `flex min-w-0 flex-col items-start gap-0.5 border-l px-3.5 ${KIT_PANEL_RULE}`
const RIGHT = `flex min-w-0 flex-col items-start gap-0.5 border-l pl-3.5 ${KIT_PANEL_RULE}`
/** Label · figure · its note (K2 a: the note beside its figure, owner 10-29). */
const FIGS =
  'grid w-full grid-cols-[max-content_max-content_minmax(0,1fr)] items-baseline gap-x-2.5 gap-y-px'

function Segs({ segs }: { segs: readonly Seg[] }) {
  return (
    <>
      {segs.map((s, i) =>
        s.bold === true ? <b key={i}>{s.text}</b> : <span key={i}>{s.text}</span>
      )}
    </>
  )
}

function Note({ note }: { note: string }) {
  return (
    <span data-note="" className={`${MUTED} min-w-0`}>
      {noteParts(note).map((p, i) =>
        p.quoted ? (
          <span key={i} data-quoted="" className="text-foreground">
            {p.text}
          </span>
        ) : (
          <span key={i}>{p.text}</span>
        )
      )}
    </span>
  )
}

/** What a linked form's two buttons open: Link to Someone Else… or Ignore…, on that response. */
export type OnFormFix = (response: FormResponseOut, kind: 'link' | 'ignore') => void

/**
 * Under Match, a form already linked (owner 2026-12-23): two quiet buttons to take it off this person, and what either
 * does to the request it made. Its own panel holds them, never the row's action column: a wrong link is rare.
 */
function FormFixLine({
  fix,
  names,
  onFix,
}: {
  fix: FormFix
  names: SessionIndex
  onFix: OnFormFix
}) {
  const { response } = fix
  return (
    <div data-form-fix="" className="mt-1">
      <span className="flex flex-wrap items-center gap-1">
        {fix.sent !== '' && <span className={`${MUTED} mr-0.5`}>{`${fix.sent} response:`}</span>}
        {fix.link && (
          <RowAction
            tone="quiet"
            label="Link to Someone Else…"
            onClick={() => onFix(response, 'link')}
          />
        )}
        <RowAction tone="quiet" label="Ignore…" onClick={() => onFix(response, 'ignore')} />
      </span>
      <span className={`${MUTED} mt-0.5 block`}>{unlinkLine(fix, names)}</span>
    </div>
  )
}

/**
 * An adult aid form response opened on Form intake (adult aid form design §10; mock v2 steps 14–16): its figures
 * with each parse note beside its figure (K2 a), the answers that price nothing on one line, the special
 * circumstances and signature, then the match evidence and every response. POC, race/ethnicity and gender identity
 * are never in the read; the respondent email shows only inside Link….
 */
export function AdultFormPanels({
  response,
  year,
  names,
  change = null,
  flagged = null,
  weekend = '',
  onFix = null,
}: {
  response: FormResponseOut
  year: number
  names: SessionIndex
  /** The form change on the request this response prices (its Became's), for the Responses panel (GF-4). */
  change?: FormChangeOut | null
  /** A second response after a decision, flagged and not applied: its figures sit beside this one's. */
  flagged?: FormResponseOut | null
  /** The weekend it is for, when the row shows more than one form: it tells them apart. */
  weekend?: string
  /** Casework on an open season: a linked form's Link to Someone Else… and Ignore…. */
  onFix?: OnFormFix | null
}) {
  const evidence = matchEvidence(response, names, year)
  const fixes = onFix === null ? [] : formFixes({ response, flagged, change })
  return (
    <div data-adult-form-panels="" className={PANELS}>
      <div className={LEFT}>
        <span
          className={KIT_PHEAD}
        >{`Adult aid form · ${response.submitted_at ? campDayOf(response.submitted_at) : ''}${weekend === '' ? '' : ` · ${weekend}`}`}</span>
        <div className={FIGS}>
          {figureRows(response, year, flagged).map((f, i) => (
            <div key={f.label} data-figure={PRICED_FIELDS[i]} className="contents">
              <span className={`${MUTED} font-semibold whitespace-nowrap`}>{f.label}</span>
              <span
                data-value=""
                className={`text-right whitespace-nowrap tabular-nums ${f.value === null ? `${POOL_NEGATIVE_INK} italic` : ''}`}
              >
                {f.value ?? 'unknown'}
              </span>
              {f.note === '' ? <span /> : <Note note={f.note} />}
            </div>
          ))}
        </div>
        <div className={`${MUTED} mt-[3px]`}>{alsoLine(response)}</div>
      </div>
      <div className={MIDDLE}>
        <span className={KIT_PHEAD}>Special circumstances</span>
        {(response.special_circumstances ?? '').trim() === '' ? (
          <span className={MUTED}>Left blank</span>
        ) : (
          <span className="text-foreground italic">{`“${response.special_circumstances}”`}</span>
        )}
        <div className={`${MUTED} mt-[3px]`}>{signedLine(response)}</div>
      </div>
      <div className={RIGHT}>
        <span className={KIT_PHEAD}>Match</span>
        <span>
          <Segs segs={evidence.segs} />
          {evidence.muted !== '' && <span className={MUTED}>{` ${evidence.muted}`}</span>}
        </span>
        {onFix !== null &&
          fixes.map((fix) => (
            <FormFixLine key={fix.response.response_id} fix={fix} names={names} onFix={onFix} />
          ))}
        <span className={`${KIT_PHEAD} mt-[7px]`}>Responses</span>
        <ul className="m-0 list-none p-0">
          {responseLines(response, year, change, flagged).map((line, i) => (
            // Two earlier responses can read alike (same day, same figures): the place keeps keys apart.
            <li
              key={`${String(i)}:${line.text}`}
              className={line.current ? 'text-foreground' : MUTED}
            >
              {line.text}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
