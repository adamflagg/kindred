import { Fragment, type ReactNode } from 'react'

import type { ApiAidHistoryOperation } from '../../../types/api-types'
import type { AidView } from '../view/asOf'
import {
  KIT_HIGHLIGHT_EDGE,
  KIT_LINK_SM,
  KIT_META,
  KIT_PANEL,
  KIT_PILL,
  KIT_ROW_HIGHLIGHT,
} from '../../../kit/tokens'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { StateLine } from '../../../kit/States'
import { HistoryPanels } from './HistoryPanels'
import { KIND_LABELS, KIND_TONE, operationWords, PER_PAGE, pageBreakWords } from './historyModel'

const HIST = TABLE_LOOK.history

const NO_STARTS: ReadonlyArray<{ page: number; index: number }> = []

/**
 * Season › History's log, inside the box (spec §7.2 C; D49; history-v2.html): one line per operation,
 * newest first, as the server sent them, `table-fixed` at 124/190/132/auto/60. A page-break row starts
 * each later page (`starts`, from `pageStarts`); `tail` is the last row while more is to come. A click
 * opens or closes a line (the page keeps `open=` in the URL); the opened line is as wide as the box
 * (`lineWidth`, from `useFitToViewport`), stuck at its left.
 */
export function HistoryTable({
  operations,
  open,
  onToggle,
  view,
  starts = NO_STARTS,
  perPage = PER_PAGE,
  total = operations.length,
  lineWidth = 0,
  tail = null,
  onClearFilters,
}: {
  operations: readonly ApiAidHistoryOperation[]
  open: readonly string[]
  onToggle: (operationId: string) => void
  view: AidView
  starts?: ReadonlyArray<{ page: number; index: number }>
  perPage?: number
  total?: number
  lineWidth?: number
  tail?: ReactNode
  /** With no operations, the empty row's Clear filters link (history-m3). */
  onClearFilters?: () => void
}) {
  const breakAt = new Map(starts.map((s) => [s.index, s.page]))
  return (
    <table className={HIST.table}>
      <colgroup>
        <col className="w-[124px]" />
        <col className="w-[190px]" />
        <col className="w-[132px]" />
        <col />
        <col className="w-[60px]" />
      </colgroup>
      <thead>
        <tr>
          <th className={HIST.th}>When</th>
          <th className={HIST.th}>Who</th>
          <th className={HIST.th}>Kind</th>
          <th className={HIST.th}>What happened</th>
          <th className={HIST.thMoney} title="How many records the operation wrote">
            Rows
          </th>
        </tr>
      </thead>
      <tbody>
        {operations.length === 0 && (
          <tr>
            <td colSpan={5} className={`${KIT_PANEL} px-2 py-1.5`}>
              <StateLine tone="muted" as="span">
                No operations match these filters.
              </StateLine>
              {onClearFilters !== undefined && (
                <>
                  {' '}
                  <button type="button" className={KIT_LINK_SM} onClick={onClearFilters}>
                    Clear filters
                  </button>
                </>
              )}
            </td>
          </tr>
        )}
        {operations.map((op, index) => {
          const words = operationWords(op)
          const isOpen = open.includes(op.operation_id)
          const page = breakAt.get(index)
          return (
            <Fragment key={op.operation_id}>
              {page !== undefined && (
                <tr data-page-start={page}>
                  <td colSpan={5} className={`${KIT_META} bg-muted/35 px-2 py-0.5`}>
                    {pageBreakWords(page, perPage, total)}
                  </td>
                </tr>
              )}
              <tr
                data-operation={op.operation_id}
                className={
                  isOpen
                    ? `cursor-pointer ${KIT_ROW_HIGHLIGHT}`
                    : 'hover:bg-muted/40 cursor-pointer'
                }
                onClick={() => onToggle(op.operation_id)}
              >
                <td className={isOpen ? `${HIST.td} ${KIT_HIGHLIGHT_EDGE}` : HIST.td}>
                  <span className="text-muted-foreground mr-1 inline-block w-3 text-[10px]">
                    {isOpen ? '▾' : '▸'}
                  </span>
                  {words.when}
                </td>
                <td className={HIST.tdCut} title={words.who}>
                  {words.who}
                </td>
                <td className={HIST.td}>
                  <span className={KIT_PILL[KIND_TONE[op.kind]]}>{KIND_LABELS[op.kind]}</span>
                </td>
                <td
                  className={HIST.tdCut}
                  title={`${words.what}${words.reason === null ? '' : ` · “${words.reason}”`}`}
                >
                  <span>{words.what}</span>
                  {words.reason !== null && (
                    <span className="text-muted-foreground text-xs">{` · “${words.reason}”`}</span>
                  )}
                </td>
                <td className={HIST.tdMoney}>{op.rows}</td>
              </tr>
              {isOpen && (
                <tr>
                  <td colSpan={5} className={HIST.detail}>
                    <div className={HIST.detailFrame} style={{ width: lineWidth || undefined }}>
                      <HistoryPanels operation={op} view={view} />
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          )
        })}
        {tail !== null && (
          <tr>
            <td colSpan={5} className={`${KIT_PANEL} text-muted-foreground px-2 py-1.5`}>
              {tail}
            </td>
          </tr>
        )}
      </tbody>
    </table>
  )
}
