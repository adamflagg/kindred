import type { DataColumn } from './DataTable'
import { KIT_ROW_ACTION_TAG, KIT_ROW_BTN, KIT_ROW_BTN_MAIN, KIT_ROW_BTN_QUIET } from './kitType'

/** One row's action: its Title Case words (ending "…" when it opens something), what it does, and its title. */
export interface RowActionSpec {
  readonly label: string
  readonly onClick: () => void
  readonly title?: string | undefined
  readonly disabled?: boolean | undefined
  /**
   * B4 (rule 29): 'main' is the row's fix, the forest button; 'quiet' is Mark Reviewed, small and grey under it.
   * Unset: the plain row button, as before.
   */
  readonly tone?: 'main' | 'quiet' | undefined
  /** Rule 29: the session a stacked main action is for ("S3"); a tagged action takes a line of its own. */
  readonly tag?: string | undefined
}

const TONE_CLASS = { main: KIT_ROW_BTN_MAIN, quiet: KIT_ROW_BTN_QUIET } as const

/**
 * A row's own action in a grid cell (design-language rule 20): the 20px `KIT_ROW_BTN`, so the row keeps the grid's
 * 30px. The click is also a click on the row, so the row opens; the page draws the editor in its detail line.
 */
export function RowAction({ label, onClick, title, disabled, tone }: RowActionSpec) {
  return (
    <button
      type="button"
      className={tone === undefined ? KIT_ROW_BTN : TONE_CLASS[tone]}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </button>
  )
}

/**
 * The action column (rule 20): no header words, no sort, not in the CSV. `action` returns null on a row with
 * nothing to do, which draws an empty cell (never the grid's dash). It may return two actions (Form intake's Link… ·
 * Ignore…): both row buttons, side by side, the cell titled with both.
 */
// eslint-disable-next-line react-refresh/only-export-components -- a column factory, kept beside the button it draws
export function actionColumn<Row>({
  key = 'action',
  width,
  action,
}: {
  readonly key?: string
  readonly width?: number | undefined
  readonly action: (row: Row) => RowActionSpec | readonly RowActionSpec[] | null
}): DataColumn<Row> {
  const specs = (row: Row): readonly RowActionSpec[] => {
    const spec = action(row)
    return spec === null ? [] : 'label' in spec ? [spec] : spec
  }
  return {
    key,
    header: '',
    width,
    sortable: false,
    inCsv: false,
    value: () => '',
    title: (row) => {
      const titles = specs(row)
        .map((s) => s.title)
        .filter((t): t is string => t !== undefined)
      return titles.length === 0 ? undefined : titles.join(' · ')
    },
    render: (row) => {
      const list = specs(row)
      if (list.length === 0) return ''
      if (list.some((s) => s.tone !== undefined)) return <ActionLines list={list} />
      if (list.length === 1 && list[0] !== undefined) return <RowAction {...list[0]} />
      return (
        <span className="inline-flex gap-1">
          {list.map((s) => (
            <RowAction key={s.label} {...s} />
          ))}
        </span>
      )
    },
  }
}

/**
 * Rule 29's stack: untagged fixes share the first line (Link… · Ignore…), each tagged fix takes a line led by its
 * session, and the quiet action goes last on its own line.
 */
function ActionLines({ list }: { list: readonly RowActionSpec[] }) {
  const lines: RowActionSpec[][] = []
  let open: RowActionSpec[] | null = null
  for (const spec of list.filter((s) => s.tone !== 'quiet')) {
    if (spec.tag !== undefined) {
      lines.push([spec])
      open = null
    } else if (open === null) {
      open = [spec]
      lines.push(open)
    } else open.push(spec)
  }
  const quiet = list.filter((s) => s.tone === 'quiet')
  if (quiet.length > 0) lines.push(quiet)
  return (
    <span className="flex flex-col items-start gap-[5px]">
      {lines.map((line, i) => (
        // flex-wrap: a long session name ("River `n` Ridge Quest") sits above its button rather than pushing it out
        // of the cell; buttons are keyed by place, as two fixes can share their words (two Settle Session…).
        <span key={i} data-action-line="" className="inline-flex flex-wrap items-center gap-1">
          {line[0]?.tag !== undefined && <span className={KIT_ROW_ACTION_TAG}>{line[0].tag}</span>}
          {line.map((s, j) => (
            <RowAction key={`${String(j)}:${s.label}`} {...s} />
          ))}
        </span>
      ))}
    </span>
  )
}
