import { Fragment, useState } from 'react'
import { Link } from 'react-router'

import { useAidHistoryOperation } from '../../../hooks/camperships/useAidHistory'
import {
  useAidSessionRecords,
  type SessionRecords,
} from '../../../hooks/camperships/useAidSessionNames'
import { hasStatus } from '../../../services/camperships/aidApi'
import type { ApiAidHistoryOperation, ApiAidHistoryRow } from '../../../types/api-types'
import type { AidView } from '../view/asOf'
import { StateLine } from '../../../kit/States'
import { KIT_LINK, KIT_LINK_SM, KIT_PANEL_RULE, KIT_PILL } from '../../../kit/tokens'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { formatCampDateTime } from '../../../kit/dates'
import { formatMoney } from '../../../kit/money'
import {
  actorWords,
  changeItems,
  type ChangeItem,
  compactGroups,
  COUNTS_IN_HELP,
  householdHref,
  KIND_LABELS,
  KIND_TONE,
  openLinks,
  operationWords,
  requestHref,
  rowSession,
  rowView,
  runSummary,
  type CompactGroup,
} from './historyModel'

const FIRST = 8
const ROWS_SHOWN = 25
/** cf-pmeta: 12.5/18 muted (the opened row's meta lines). */
const PMETA = 'text-muted-foreground text-[12.5px] leading-[18px]'
/** cf-phead: 11/15 700 uppercase .05em. KIT_PANEL_HEAD is the household receipt's sentence-case head, shared by other surfaces. */
const PHEAD =
  'text-muted-foreground text-[11px] leading-[15px] font-bold tracking-[.05em] uppercase'
const COMPACT = TABLE_LOOK.compact

function CompactTable({ group }: { group: CompactGroup }) {
  const [all, setAll] = useState(false)
  const rows = all ? group.rows : group.rows.slice(0, FIRST)
  const round = group.rows.some((r) => r.round !== null)
  // A placement's Round can read "after offer", so the column is wider, and its head says what the round means
  // (season-history.html, owner 10-10 B).
  const placements = group.amountLabel === 'Grant placed'
  const foot =
    all || group.rows.length <= FIRST
      ? 'Total, as recorded'
      : `All ${String(group.rows.length)}, as recorded`
  return (
    <div className="flex w-full flex-col items-start gap-0.5">
      <div className={COMPACT.wrap}>
        <table data-testid="compact-table" className={COMPACT.table}>
          <colgroup>
            <col style={{ width: 128 }} />
            <col style={{ width: 150 }} />
            <col />
            {round && <col style={{ width: placements ? 82 : 56 }} />}
            <col style={{ width: 100 }} />
          </colgroup>
          <thead>
            <tr>
              <th className={COMPACT.th}>Camper</th>
              <th className={COMPACT.th}>Household</th>
              <th className={COMPACT.th}>Session</th>
              {round && (
                <th className={COMPACT.th} title={placements ? COUNTS_IN_HELP : undefined}>
                  Round
                </th>
              )}
              <th className={`${COMPACT.th} text-right`}>{group.amountLabel}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className={COMPACT.td} title={r.camper}>
                  {r.camperHref === null ? (
                    <span className={r.householdRequest ? 'text-muted-foreground' : ''}>
                      {r.camper}
                    </span>
                  ) : (
                    <Link to={r.camperHref} className={KIT_LINK_SM}>
                      {`${r.camper} ›`}
                    </Link>
                  )}
                </td>
                <td className={COMPACT.td} title={r.household}>
                  {r.householdHref === null ? (
                    r.household
                  ) : (
                    <Link to={r.householdHref} className={KIT_LINK_SM}>
                      {`${r.household} ›`}
                    </Link>
                  )}
                </td>
                <td className={COMPACT.td} title={r.sessionFull === '' ? undefined : r.sessionFull}>
                  {r.session}
                </td>
                {round && (
                  <td className={COMPACT.td} title={r.roundTitle ?? undefined}>
                    {r.roundMuted ? (
                      <span className="text-muted-foreground">{r.round}</span>
                    ) : (
                      (r.round ?? '')
                    )}
                  </td>
                )}
                <td className={`${COMPACT.td} text-right tabular-nums`}>{formatMoney(r.amount)}</td>
              </tr>
            ))}
          </tbody>
          {group.total !== null && (
            <tfoot>
              <tr>
                <td colSpan={round ? 4 : 3} className={COMPACT.totalCell}>
                  {foot}
                </td>
                <td className={`${COMPACT.totalCell} text-right tabular-nums`}>
                  {formatMoney(group.total)}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {group.rows.length > FIRST && (
        <button
          type="button"
          className={`${KIT_LINK_SM} cursor-pointer`}
          onClick={() => setAll(!all)}
        >
          {all ? 'Show the first 8' : `Show all ${String(group.rows.length)}`}
        </button>
      )}
    </div>
  )
}

/** The mock's change list (.cf-chgl): muted nowrap keys, the old value struck, the new one bold. */
function ChangeList({ items }: { items: readonly ChangeItem[] }) {
  return (
    <ul className="m-0 grid list-none grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-px p-0 text-[12.5px] leading-[18px]">
      {items.map((item, i) => (
        <Fragment key={`${String(i)}:${item.label}`}>
          {item.label !== '' && (
            <li className="text-muted-foreground whitespace-nowrap">{item.label}</li>
          )}
          <li className={item.label === '' ? 'col-span-2' : undefined}>
            {item.before !== null && (
              <>
                <s className="text-muted-foreground">{item.before}</s>
                {' → '}
              </>
            )}
            <b className="text-foreground font-bold">{item.after}</b>
          </li>
        </Fragment>
      ))}
    </ul>
  )
}

function RowBlock({
  row,
  view,
  sessions,
}: {
  row: ApiAidHistoryRow
  view: AidView
  sessions: SessionRecords | undefined
}) {
  const v = rowView(row, sessions)
  const camperHref = requestHref(row, v.householdCmId, view)
  const session = rowSession(row, view.year, sessions)
  const items = changeItems(v)
  return (
    <div data-history-row className="flex flex-col items-start gap-0.5">
      {v.camperName !== null && (
        <span className={PMETA}>
          {camperHref === null ? (
            v.camperName
          ) : (
            <Link to={camperHref} className={KIT_LINK_SM}>{`${v.camperName} ›`}</Link>
          )}
          {session !== null && ` · ${session}`}
          {v.householdCmId !== null && (
            <>
              {' · '}
              <Link to={householdHref(v.householdCmId, view)} className={KIT_LINK_SM}>
                {`${v.householdName ?? ''} ›`}
              </Link>
            </>
          )}
        </span>
      )}
      {items.length > 0 && <ChangeList items={items} />}
      {v.hidden > 0 && (
        <span
          className={PMETA}
        >{`and ${String(v.hidden)} recorded ${v.hidden === 1 ? 'detail' : 'details'} not listed`}</span>
      )}
    </div>
  )
}

function Blocks({
  rows,
  view,
  sessions,
  first = ROWS_SHOWN,
}: {
  rows: readonly ApiAidHistoryRow[]
  view: AidView
  sessions: SessionRecords | undefined
  first?: number
}) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, first)
  return (
    <>
      {shown.map((row, i) => (
        <RowBlock
          key={`${row.entity}:${row.entity_id}:${String(i)}`}
          row={row}
          view={view}
          sessions={sessions}
        />
      ))}
      {!all && rows.length > first && (
        <button
          type="button"
          className={`${KIT_LINK_SM} cursor-pointer`}
          onClick={() => setAll(true)}
        >{`Show all ${String(rows.length)} rows`}</button>
      )}
    </>
  )
}

/** A block after the first gets a dotted amber rule above it. */
const BLOCK =
  'border-t border-dotted border-amber-300 pt-2 first:border-t-0 first:pt-0 dark:border-amber-800'

function WhatChanged({ operation, view }: { operation: ApiAidHistoryOperation; view: AidView }) {
  const detail = useAidHistoryOperation(operation.operation_id)
  // A row's session reads by its name ("Session 2"), as the Rules tab's do.
  const sessions = useAidSessionRecords(view.year)
  const [theirs, setTheirs] = useState(false)
  if (detail.isLoading) return <StateLine loading>Loading its rows…</StateLine>
  if (detail.data === undefined) {
    // A 404 is an answer (not in this season's log): retrying can't change it.
    if (hasStatus(detail.error, 404)) {
      return <StateLine tone="error">This operation is not in the log you can read.</StateLine>
    }
    return (
      <StateLine tone="error">
        Its rows didn&apos;t load.{' '}
        <button
          type="button"
          className={`${KIT_LINK_SM} cursor-pointer`}
          onClick={() => void detail.refetch()}
        >
          Try Again
        </button>
      </StateLine>
    )
  }
  const { groups, rest, omitted } = compactGroups(detail.data.rows, view, sessions)
  // An intake run's changed requests are what staff open it for, so they show at once; its other records stay folded.
  const intake = operation.kind === 'intake'
  const shows = (r: ApiAidHistoryRow) => intake && r.entity === 'aid_requests' && r.before !== null
  const changed = rest.filter(shows)
  const others = rest.filter((r) => !shows(r))
  return (
    <div className="space-y-2">
      {groups.map((group) => (
        <div key={group.head} className={BLOCK}>
          <CompactTable group={group} />
        </div>
      ))}
      {omitted > 0 && (
        <div className={PMETA}>
          {`and ${String(omitted)} recorded ${omitted === 1 ? 'row' : 'rows'} not listed: removals that cancel a placement`}
        </div>
      )}
      {changed.length > 0 && (
        <div className={`${BLOCK} space-y-2`}>
          <Blocks rows={changed} view={view} sessions={sessions} first={FIRST} />
        </div>
      )}
      {intake && others.length > 0 ? (
        <div className={`${BLOCK} space-y-1`}>
          <div className="font-semibold">Also in this run</div>
          <div className={PMETA}>{runSummary(others)}</div>
          {theirs ? (
            <>
              <Blocks rows={others} view={view} sessions={sessions} />
              <button
                type="button"
                className={`${KIT_LINK_SM} cursor-pointer`}
                onClick={() => setTheirs(false)}
              >
                Hide their rows
              </button>
            </>
          ) : (
            <button
              type="button"
              className={`${KIT_LINK_SM} cursor-pointer`}
              onClick={() => setTheirs(true)}
            >{`Show their ${String(others.length)} rows`}</button>
          )}
        </div>
      ) : (
        others.length > 0 && (
          <div className={`${BLOCK} space-y-2`}>
            <Blocks rows={others} view={view} sessions={sessions} />
          </div>
        )
      )}
    </div>
  )
}

function OpenPanel({ operation, view }: { operation: ApiAidHistoryOperation; view: AidView }) {
  const detail = useAidHistoryOperation(operation.operation_id)
  const links = openLinks(operation, detail.data?.rows ?? [], view)
  return (
    <div className="flex flex-col gap-1">
      {links.households.map((h) => (
        <Link key={h.href} to={h.href} className={KIT_LINK}>
          {h.label}
        </Link>
      ))}
      {links.fullList !== null && (
        <Link to={links.fullList.href} className={`${KIT_LINK} font-bold`}>
          {links.fullList.label}
        </Link>
      )}
      {links.manyFamilies !== null && <span className={PMETA}>{links.manyFamilies}</span>}
      {links.rules !== null && (
        <Link to={links.rules.href} className={KIT_LINK}>
          {links.rules.label}
        </Link>
      )}
      {links.nothing !== null && <span className={PMETA}>{links.nothing}</span>}
    </div>
  )
}

/** The opened row (spec §7.2 D, owner 10-06): why | What changed | Open, split by dashed amber rules, at 13.5/20 (hi-open). */
export function HistoryPanels({
  operation,
  view,
}: {
  operation: ApiAidHistoryOperation
  view: AidView
}) {
  const words = operationWords(operation)
  const PANEL = 'flex min-w-0 flex-col items-start gap-0.5 px-[14px]'
  return (
    <div
      data-testid="history-panels"
      className="grid grid-cols-[minmax(0,4fr)_minmax(0,7fr)_minmax(150px,2.6fr)] text-[13.5px] leading-5"
    >
      <div className="flex min-w-0 flex-col items-start gap-0.5 pr-[14px]">
        {operation.reason === '' ? (
          <span className={PMETA}>No reason recorded.</span>
        ) : (
          <span className="font-semibold">{`“${operation.reason}”`}</span>
        )}
        <span className={PMETA}>
          {`${actorWords(operation.actor)} · ${formatCampDateTime(operation.at)} · `}
          <span className={KIT_PILL[KIND_TONE[operation.kind]]}>{KIND_LABELS[operation.kind]}</span>
        </span>
        <span>{words.what}</span>
        <span
          className={PMETA}
          title={`Operation ${operation.operation_id}: search the log by this id`}
        >{`${String(operation.rows)} ${operation.rows === 1 ? 'row' : 'rows'} · id ${operation.operation_id}`}</span>
      </div>
      <div className={`border-l ${PANEL} ${KIT_PANEL_RULE}`}>
        <div className={PHEAD}>What changed</div>
        <WhatChanged operation={operation} view={view} />
      </div>
      <div className={`border-l ${PANEL} ${KIT_PANEL_RULE}`}>
        <div className={PHEAD}>Open</div>
        <OpenPanel operation={operation} view={view} />
      </div>
    </div>
  )
}
