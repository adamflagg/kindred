import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'

import type { ApiAidHouseholdPage, ApiAidHouseholdRequest } from '../../../types/api-types'
import { ExternalLink } from 'lucide-react'

import { CampMinderIcon } from '../../icons'
import { costReasonLower } from './costReasons'
import { campDay, formatShortDate } from '../../../kit/dates'
import type { AidView } from '../view/asOf'
import { Money } from '../../../kit/MoneyText'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { AttentionChip } from '../requests/NeedsAttentionCell'
import { HouseholdChip } from '../../../kit/Pills'
import { ConfirmationState, OriginMark } from '../marks/RequestMarks'
import { StatusPill } from '../../../kit/Pills'
import { RetiredMark } from '../../../kit/RetiredMark'
import { isRetired } from '../../../utils/retired'
import { addedReasonWords } from './addedReason'
import { addedByWords, originOf, originReason, type OriginWords } from '../intake/intakeModel'
import { toPlaceHref } from '../money/moneyTabs'
import { TO_PLACE_STEP, TODO_LOWER_AWARD, TODO_REFUND_GRANT } from '../requests/attention'
import { requestStage } from '../requests/stage'
import { DecisionPanel } from './DecisionPanel'
import {
  appliedBy,
  campMinderPersonUrl,
  camperOf,
  cancellationWords,
  cardCost,
  cardDecided,
  cardNotes,
  householdChipName,
  requestStatusWords,
  roundLines,
  heldMatchWords,
  shareConfirmation,
  unreachedRounds,
  type RoundLine,
  householdLabel,
  type HouseholdLabel,
  isGapped,
} from './householdModel'
import { HouseholdLabelText } from './HouseholdLabel'
import { staffNames, whoWords } from './historyWords'
import { formatExactMoney, formatMoney, toCents } from '../../../kit/money'
import { HH_AMBER_NOTE, HH_CARD, HH_NOTE } from '../../../kit/kitStyles'
import { HH_LINK_CM } from './householdStyles'
import { ReceiptDetailsButton, ReceiptVersions } from './ReceiptVersions'
import { useReceiptDetails } from './useReceiptDetails'
import { KIT_LINK_INLINE, KIT_QUIET_LINK_SM_DOTTED } from '../../../kit/tokens'

/**
 * A CampMinder link (N7): "Person" in Title Case (CampMinder has no household record; Decision 2), drawn as the summer camper panel
 * draws its CampMinder link (CamperDetailsPanel: the CM icon, the label, the external-link glyph).
 * It opens CampMinder in a new tab.
 */
export function CampMinderLink({ href, label }: { href: string; label: 'Person' }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={HH_LINK_CM}>
      {/* Hidden from the link's name, so it reads as its label alone. */}
      <span aria-hidden="true" className="inline-flex">
        <CampMinderIcon className="h-4 w-4" />
      </span>
      <span>{label}</span>
      <ExternalLink className="h-3 w-3 opacity-60" />
    </a>
  )
}

/**
 * A chip for a household on the page; a household outside it (chip 0) is its plain name (M6). Beside
 * the chip, which is unchanged, the server's label names the household (#3025), its tie-break muted.
 */
function PayerLabel({
  chip,
  name,
  label = null,
}: {
  chip: number
  name: string
  label?: HouseholdLabel | null
}) {
  if (chip <= 0) return <span className="text-xs">{name}</span>
  return (
    <>
      <HouseholdChip index={chip} name={name} />
      {label !== null && (
        <span className="text-[12.5px]">
          {' '}
          <HouseholdLabelText label={label} />
        </span>
      )}
    </>
  )
}

function MoneyLine({
  request,
  page,
}: {
  request: ApiAidHouseholdRequest
  page: ApiAidHouseholdPage
}) {
  const row = request.row
  const payer = request.shares[0]
  const other = payer !== undefined && payer.household_cm_id !== row.household_cm_id ? payer : null
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13.5px]">
      {other && (
        <span className="inline-flex items-center gap-1.5">
          <span className={HH_NOTE}>paid by</span>
          <PayerLabel
            chip={other.chip}
            name={householdChipName(page, other.household_cm_id)}
            label={householdLabel(page, other.household_cm_id)}
          />
        </span>
      )}
      {/* D13: the mock's "Decided $X · Posted $Y". */}
      <span>
        Decided{' '}
        <Money exact={isGapped(row.confirmation)} value={cardDecided(row)} className="font-bold" />{' '}
        · Posted{' '}
        <Money exact={isGapped(row.confirmation)} value={row.total_posted} className="font-bold" />
      </span>
      {row.confirmation && <ConfirmationState confirmation={row.confirmation} />}
    </div>
  )
}

/** The mock's .sharet: 13px, padding 4/6, bottom rules. */
const SHARE = TABLE_LOOK.share
/** The server's to-dos the card draws as an amber note, each with its test id. */
const TODO_NOTE_IDS: Readonly<Record<string, string>> = {
  [TODO_LOWER_AWARD]: 'lower-award',
  [TODO_REFUND_GRANT]: 'refund-grant',
}

function ShareTable({
  request,
  page,
}: {
  request: ApiAidHouseholdRequest
  page: ApiAidHouseholdPage
}) {
  return (
    <table aria-label="Payer shares" className={SHARE.table}>
      <thead>
        <tr>
          <th className={SHARE.th}>Payer</th>
          <th className={`${SHARE.th} text-right`}>Share</th>
          <th className={`${SHARE.th} text-right`}>Decided</th>
          <th className={`${SHARE.th} text-right`}>Posted</th>
          {/* D12: the mock's header. */}
          <th className={SHARE.th}>Confirmation</th>
        </tr>
      </thead>
      <tbody>
        {request.shares.map((share) => {
          const confirmation = shareConfirmation(share)
          return (
            <tr key={share.household_cm_id}>
              <td className={SHARE.td}>
                <PayerLabel
                  chip={share.chip}
                  name={householdChipName(page, share.household_cm_id)}
                  label={householdLabel(page, share.household_cm_id)}
                />
              </td>
              <td
                className={`${SHARE.td} text-right tabular-nums`}
              >{`${String(share.share_pct)}%`}</td>
              <td className={`${SHARE.td} text-right tabular-nums`}>
                <Money exact={isGapped(confirmation)} value={share.decided} />
              </td>
              <td className={`${SHARE.td} text-right tabular-nums`}>
                <Money exact={isGapped(confirmation)} value={share.posted} />
              </td>
              <td className={SHARE.td}>
                {confirmation ? <ConfirmationState confirmation={confirmation} /> : '—'}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

interface RequestCardProps {
  readonly request: ApiAidHouseholdRequest
  readonly page: ApiAidHouseholdPage
  /** The season the receipts' rules links carry (Decision 9); live (Decision 36). */
  readonly view: AidView
  readonly checklist?: ((line: RoundLine) => ReactNode) | undefined
  readonly nextAction?: ((line: RoundLine) => ReactNode) | undefined
  /** A full-width row under a round's line in the decision panel. */
  readonly lineDetail?: ((line: RoundLine) => ReactNode) | undefined
  /** The late match line's button, and the form under it (Mark Posted, Undo Posted). */
  readonly lateMatchAction?: ((line: RoundLine) => ReactNode) | undefined
  readonly lateMatchDetail?: ((line: RoundLine) => ReactNode) | undefined
  /** The card's own actions (PR 8): Edit…, Round 3…, Put on Hold…, Cancel… */
  readonly actions?: ReactNode | undefined
  /** The shared editor, opened in place on the card (§4.6). */
  readonly editor?: ReactNode | undefined
  /** The cost's own buttons, after the cost: Clear and Set Cost… (cost override v2). Absent, none. */
  readonly costAction?: ReactNode | undefined
}

/** "Oct 7": the day a stored time falls on, at camp. */
function costDay(iso: string): string {
  return formatShortDate(campDay(iso))
}

/**
 * One request's card (§6.3 item 4; D32, D34, D50, D59, D81; decision-panel.html, round7.html): its
 * header, the receipt folded under its sentence with a switcher across its versions (opening by
 * itself on a hold), the per-round decision panel, and its money: one line for one payer, a share table with
 * each share's own confirmation for several.
 */
export function RequestCard({
  request,
  page,
  view,
  checklist,
  nextAction,
  lineDetail,
  lateMatchAction,
  lateMatchDetail,
  actions,
  editor,
  costAction,
}: RequestCardProps) {
  const row = request.row
  const stage = requestStage(row)
  const applied = appliedBy(request, page)
  const lines = roundLines(request)
  const heldMatch = heldMatchWords(request)
  const statusWords = requestStatusWords(row.request_status)
  const cost = cardCost(request)
  const details = useReceiptDetails(request)
  const [costDetail, setCostDetail] = useState(false)
  const override = row.cost_override ?? null
  const names = staffNames(page)
  // PR 3 (design rule 9): an added or match request carries its origin mark and its reason; staff read by name,
  // the day at camp.
  const addition = request.addition ?? null
  const origin = addition === null ? null : originOf(addition)
  const originWords: OriginWords = { who: (actor) => whoWords(actor, names), day: costDay }
  const reason = addition === null ? '' : originReason(addition, originWords)
  return (
    <div id={`request-${row.request_id}`} className={`${HH_CARD} space-y-1.5`}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <b>{camperOf(request)}</b>
        <span className="text-muted-foreground">
          {`· ${row.session_name}${row.person_cm_id > 0 ? ' ·' : ''}`}
        </span>
        {/* OD-08 mock: a camper CampMinder no longer returns has no CampMinder page, so the mark takes the link's place. */}
        {row.person_cm_id > 0 &&
          (isRetired(request.camper_retired_at) ? (
            <RetiredMark retiredAt={request.camper_retired_at} />
          ) : (
            <CampMinderLink
              href={campMinderPersonUrl(row.person_cm_id, page.year)}
              label="Person"
            />
          ))}
        {stage && !row.cancellation && <StatusPill tone={stage.tone}>{stage.text}</StatusPill>}
        {statusWords !== null && <StatusPill tone="stone">{statusWords}</StatusPill>}
        {row.award_type != null && (
          <span data-testid="award-type-chip">
            <StatusPill tone="sky">{row.award_type.label}</StatusPill>
          </span>
        )}
        {addition !== null && origin !== null && <OriginMark origin={origin} title={reason} />}
        {applied && (
          <>
            <span className={HH_NOTE}>applied by</span>
            <PayerLabel
              chip={applied.chip}
              name={applied.name}
              label={householdLabel(page, row.household_cm_id)}
            />
          </>
        )}
        {/* household-v4 section 1 (B): the receipt opens from beside the cost. */}
        <span className="ml-auto inline-flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={HH_NOTE}>
            cost <Money value={cost} className={override ? 'text-foreground font-semibold' : ''} />
          </span>
          {override && (
            <>
              <span className={HH_NOTE}>·</span>
              <button
                type="button"
                className={KIT_QUIET_LINK_SM_DOTTED}
                onClick={() => setCostDetail((now) => !now)}
              >
                {`set by staff (${costReasonLower(override.reason_code)})`}
              </button>
            </>
          )}
          {costAction}
        </span>
        <ReceiptDetailsButton request={request} open={details.open} onToggle={details.toggle} />
      </div>
      {addition !== null && !addition.live && (
        // Mock step 17: who removed it, when and why; the request is withdrawn and keeps its decisions.
        <p data-testid="removed-by" className={HH_NOTE}>
          Removed by{' '}
          <b className="text-foreground font-medium">
            {addition.retired_by ? whoWords(addition.retired_by, names) : 'staff'}
          </b>
          {addition.retired_at ? `, ${costDay(addition.retired_at)}` : ''}: “
          {addition.retire_reason ?? ''}” · its decisions are kept
        </p>
      )}
      {addition !== null && addition.live && addition.origin !== 'added' && reason !== '' && (
        // The same line the request's opened row on Requests says. Not on a removed one: it says what to do next.
        <p data-testid="origin-reason" className={HH_NOTE}>
          {reason}
        </p>
      )}
      {addition !== null && origin === 'added' && (
        // Set Cost's grammar ("Set by Name, date: “note”"), the name bold; the mark's title says the same.
        <p data-testid="added-by" className={HH_NOTE} title={addedByWords(addition, originWords)}>
          Added by{' '}
          <b className="text-foreground font-medium">
            {addition.added_by ? whoWords(addition.added_by, names) : 'staff'}
          </b>
          {addition.added_at ? `, ${costDay(addition.added_at)}` : ''}: “
          {addedReasonWords(addition.added_reason)}”
        </p>
      )}
      {row.cancellation && (
        <div>
          <StatusPill tone="stone">{cancellationWords(row.cancellation)}</StatusPill>
        </div>
      )}
      {row.award_type != null && (
        <AwardTypeLines row={row} cost={cost} who={(actor) => whoWords(actor, names)} />
      )}
      {override && costDetail && (
        <p data-testid="cost-set-detail" className={`${HH_NOTE} text-right`}>
          Set by <b className="text-foreground font-medium">{whoWords(override.actor, names)}</b>
          {override.at ? `, ${costDay(override.at)}` : ''}: “{override.note}” · without it:{' '}
          {row.rules_cost === null || row.rules_cost === undefined ? (
            'no price'
          ) : (
            <Money value={row.rules_cost} />
          )}
        </p>
      )}
      {/* Round 3 (B): the chip line on top; opened, a switcher across its versions, each diffed against the one before. */}
      <ReceiptVersions request={request} view={view} open={details.open} />
      {/* The server's notes (calculator warnings, D81's "not yet marked posted"), as the grid's attention cell words them. */}
      {/* A set cost resolves an unknown price, so that note goes while one is set; the rest stay. A line about the
          family's income or expenses its other cards carry too is said once, above them (FamilyNotes). */}
      {cardNotes(request, page)
        .filter((issue) => !(override && issue.code === 'cost_unknown'))
        .map((issue, index) => (
          <p key={`${issue.code}:${String(index)}`} className={HH_AMBER_NOTE}>
            {issue.message}
          </p>
        ))}
      {/* Owner ruling 2026-12-16: a later grant took the posted award past the cost; the server's to-do says by how
          much to lower it in CampMinder. Owner ruling 2026-12-21: a full-cost partner's grant sits on a camper who
          cancelled; the to-do says to refund the partner by Oct 30. */}
      {(row.todos ?? [])
        .filter((todo) => Object.hasOwn(TODO_NOTE_IDS, todo.code))
        .map((todo) => (
          <p key={todo.code} data-testid={TODO_NOTE_IDS[todo.code]} className={HH_AMBER_NOTE}>
            {todo.message}
          </p>
        ))}
      {/* N12: an outside grant and the match on one camper: the match is priced, the grant is left out of the offset. */}
      {row.ohc_both === true && (
        <p data-testid="ohc-both" className={HH_AMBER_NOTE}>
          {row.ohc_grant_in_lock === true
            ? 'An outside grant and the match are both on this camper. Round 1 was posted with the grant taken off, before the match was recorded: reverse one of the two.'
            : 'An outside grant and the match are both on this camper. The match is priced; the grant is not taken off this award.'}
        </p>
      )}
      {heldMatch !== null && (
        <p data-testid="match-held" className={HH_NOTE}>
          {heldMatch}
        </p>
      )}
      {/* B21 (ruled 10-04 late): a round the overnight tick passed over carries the grid's Not
          reconciled reason pill beside the server's own sentence for it. */}
      {(row.unticked ?? []).map((money) => (
        <p
          key={`unticked:${String(money.round)}:${money.code}`}
          className={`${HH_AMBER_NOTE} flex flex-wrap items-center gap-x-2 gap-y-1`}
        >
          <AttentionChip item={{ level: 'note', pill: money.label, fact: money.message }} />
          <span>{money.message}</span>
          {/* Ruling C (owner 10-06): family-level money is attached in To place, this family's lines. */}
          {money.code === 'family_level' && (
            <Link
              to={toPlaceHref(view, row.household_cm_id)}
              className={`${KIT_LINK_INLINE} cursor-pointer whitespace-nowrap`}
            >
              {`${TO_PLACE_STEP.label} ›`}
            </Link>
          )}
        </p>
      ))}
      {lines.length > 0 && (
        <div className="pt-1">
          <DecisionPanel
            lines={lines}
            unreached={unreachedRounds(request)}
            total={cardDecided(row)}
            checklist={checklist}
            nextAction={nextAction}
            lineDetail={lineDetail}
            lateMatchAction={lateMatchAction}
            lateMatchDetail={lateMatchDetail}
          />
        </div>
      )}
      {/* #2941 merged: shares.length matches the grid's payer_count (the same payers; one implied 100% line for none). */}
      {request.shares.length > 1 ? (
        <ShareTable request={request} page={page} />
      ) : // D26: a withdrawn or duplicate request with nothing decided draws no "Decided — Posted —".
      statusWords !== null && lines.length === 0 ? null : (
        <MoneyLine request={request} page={page} />
      )}
      {editor && <div className="pt-1">{editor}</div>}
      {actions !== undefined && (
        <div className="flex flex-wrap items-center gap-2 pt-1">{actions}</div>
      )}
    </div>
  )
}

/**
 * A request marked with a full-cost award type (CS-5): who marked it, and how Round 1 is made up. The label is the
 * season's, from data; the figures are the server's (`award_type`), so nothing is worked out here.
 */
function AwardTypeLines({
  row,
  cost,
  who,
}: {
  row: ApiAidHouseholdRequest['row']
  cost: number | null
  who: (actor: string) => string
}) {
  const type = row.award_type
  if (type == null) return null
  const round1 = row.rounds.find((r) => r.round === 1)
  // Held for the partner's share: nothing is priced, so the share reads "not on file" rather than −$0. The type's
  // extra is a rule of the season and doesn't depend on the share, so it shows whole.
  const shareMissing = row.holds.some((h) => h.code === 'full_cost_share_missing')
  const line = 'flex justify-between gap-6 border-b border-dotted py-0.5'
  // Drawn as a sum, as the household band is: when its whole dollars don't add up, every line keeps its cents.
  const read = (value: number) => Math.round(toCents(value) / 100)
  const addsUp =
    shareMissing ||
    cost === null ||
    round1?.decided == null ||
    read(cost) - read(type.outside_grants ?? 0) + read(type.extra_in_award ?? 0) ===
      read(round1.decided)
  const money = addsUp ? formatMoney : formatExactMoney
  return (
    <div className="space-y-1">
      {cost !== null && (
        <div data-testid="award-type-breakdown" className="max-w-sm text-[13px]">
          <div className={line}>
            <span>{`Cost (${row.session_name})`}</span>
            <span>{money(cost)}</span>
          </div>
          <div className={line}>
            <span>The partner’s share</span>
            <span>{shareMissing ? 'not on file' : `−${money(type.outside_grants ?? 0)}`}</span>
          </div>
          <div className={line}>
            <span>{`Extra in the ${type.label} award`}</span>
            <span>
              {`+${money(shareMissing ? type.extra_amount : (type.extra_in_award ?? 0))}`}
            </span>
          </div>
          <div className={`${line} font-semibold`}>
            <span>Round 1</span>
            <span>{round1?.decided == null ? '—' : money(round1.decided)}</span>
          </div>
          <div className={line}>
            <span>Family pays</span>
            <span>{type.family_pays == null ? '—' : money(type.family_pays)}</span>
          </div>
        </div>
      )}
      {type.marked_by != null && type.marked_by !== '' && (
        <p data-testid="award-type-receipt" className={HH_NOTE}>
          {`Marked ${type.label} by ${who(type.marked_by)}`}
          {type.marked_at ? `, ${costDay(type.marked_at)}` : ''}
          {type.note ? `: “${type.note}”` : ''}
          {type.allows_appeal === false ? ' · no appeal for this type' : ''}
        </p>
      )}
    </div>
  )
}
