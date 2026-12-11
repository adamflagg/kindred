/** Programs and costs' shared pieces: the flow box, the Per person head and formula, a row's name. */
import { KIT_META, KIT_PILL, KIT_SMALL } from '../../../../kit/kitType'
import { aidSessionName } from '../../common/sessionShort'
import { columnCount } from './programsCostsFlow'
import type { FlowItem } from './programsCostsLayout'
import type { CardRow } from './programsCostsModel'
import { useFlowColumns } from './useFlowColumns'

export function Flow({
  items,
  width,
  minColumn,
}: {
  items: readonly FlowItem[]
  width: number
  minColumn: number
}) {
  const count = columnCount(width, minColumn)
  const { ref, cut } = useFlowColumns(count)
  const heads = new Set(items.flatMap((item, i) => (item.head ? [i] : [])))
  const columns = cut(
    items.map(() => 1),
    heads
  )
  return (
    <div
      ref={ref}
      className="mt-0.5 grid gap-x-7"
      style={{ gridTemplateColumns: `repeat(${String(count)}, minmax(0, 1fr))` }}
    >
      {columns.map((column, c) => (
        <div key={c} className="min-w-0">
          {column.map((cell) => {
            const item = items[cell.index]
            if (item === undefined) return null
            return (
              <div
                key={`${item.key}${cell.continued ? ':again' : ''}`}
                data-flow-item={cell.index}
                data-flow-continued={cell.continued ? '' : undefined}
              >
                {cell.continued ? (item.repeat ?? item.node) : item.node}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** The Per person run's head: the read view's Standard and Infant columns; the editor labels each box on its line. */
export const PerPersonHead = ({ editing = false }: { editing?: boolean }) => (
  <div
    className={`${KIT_META} flex justify-end gap-2 border-b border-[color-mix(in_oklab,var(--border)_55%,transparent)] font-semibold`}
  >
    <span className="mr-auto font-normal">Per person</span>
    {!editing && (
      <>
        <span className="min-w-16 text-right">Standard</span>
        <span className="min-w-16 text-right">Infant</span>
      </>
    )}
  </div>
)

/**
 * The per-person formula, once under a group's header (spec §5.2 E). Infants are under 2 on the session's first day, a
 * fixed fact (owner 2026-10-08; `bunking/financial_aid/headcount.py` INFANT_UNDER_MONTHS), not a season setting.
 */
export function FormulaLine() {
  return (
    <p className={KIT_SMALL}>
      Per person: everyone but infants pays the standard rate, infants the infant rate · infants are
      under <b className="text-foreground font-medium">2</b> on the session’s first day
    </p>
  )
}

/** The row's name, with its muted tags: the program (where it adds something), minimum only, the lodging board's word. */
export function RowName({
  row,
  minimum = true,
  off = false,
}: {
  row: CardRow
  /** The editor leaves "minimum only" to the read view. */
  minimum?: boolean
  /** A row checked Not running reads muted and struck through. */
  off?: boolean
}) {
  return (
    <span className={`min-w-0 flex-1 ${off ? 'text-muted-foreground line-through' : ''}`}>
      {row.also === undefined ? (
        row.session.name
      ) : (
        // a shared row (SCIT): the Camperships short name, every full CampMinder name on hover
        <span title={[row.session, ...row.also].map((s) => s.name).join(' + ')}>
          {aidSessionName(row.session.name, row.session.type)}
        </span>
      )}
      {row.tag !== null && <span className={`${KIT_META} ml-1.5`}>{row.tag}</span>}
      {minimum && row.minimumOnly && (
        <span className={`${KIT_PILL.muted} ml-1.5`}>minimum only</span>
      )}
      {row.cancelledOnBoard && (
        <span className={`${KIT_META} ml-1.5`}>cancelled on the lodging board</span>
      )}
    </span>
  )
}
