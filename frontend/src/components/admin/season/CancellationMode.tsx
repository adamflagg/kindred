/**
 * The cancellation mode of the season card: a box on every session, and nothing else to edit. A ticked session leaves
 * every other page and figure once it is saved; unticked, it is back as it was.
 *
 * All-gender sessions and Adult Regs have no box: they go with their main session, whose count has their people in it.
 */
import { useCancelledSessions, useMarkCancelled } from '../../../hooks/useCancelledSessions'
import { Checkbox } from '../../../kit/Checkbox'
import { QueryGuard } from '../../../kit/QueryGuard'
import { StateLine } from '../../../kit/States'
import toast from '../../../kit/toast'
import {
  KIT_AMBER_NOTE,
  KIT_BAND_WARN,
  KIT_BTN,
  KIT_BTN2,
  KIT_PANEL_HEAD,
  KIT_ROW_RULE,
  KIT_SMALL,
  KIT_TH_GREY,
  KIT_WARN_LINE,
} from '../../../kit/tokens'
import {
  markGroups,
  markWrites,
  stillEnrolled,
  toggleMark,
  type MarkGroup,
  type MarkRow,
  type Marks,
} from './cancellationModel'

const GRID = 'grid grid-cols-[18px_minmax(0,1fr)_136px_112px] items-center gap-x-2.5 px-1.5'

/** The line that says which mode this is, over the card. */
export function CancellationStrip({ onLeave }: { readonly onLeave: () => void }) {
  return (
    <div
      className={`${KIT_WARN_LINE} mb-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 text-[13px]`}
    >
      <p className="min-w-0 flex-1 basis-[420px]">
        <b>Cancellation mode.</b> Tick a session that camp cancelled. It leaves every other page and
        every figure. Untick it and it is back as it was. Nothing changes until you save.
      </p>
      <button type="button" className={KIT_BTN2} onClick={onLeave}>
        Leave
      </button>
    </div>
  )
}

const Head = ({ children }: { readonly children: string }) => (
  <div
    className={`${GRID} ${KIT_TH_GREY} border-border border-b text-xs leading-[22px] font-semibold`}
  >
    <span />
    <span>{children}</span>
    <span>Dates</span>
    <span className="text-right">Still enrolled</span>
  </div>
)

function Row({ row, onToggle }: { readonly row: MarkRow; readonly onToggle: () => void }) {
  const fresh = row.changed && row.ticked
  const people = row.enrolled === 0 ? 'nobody enrolled' : `${String(row.enrolled)} still enrolled`
  const note = row.changed ? (row.ticked ? '' : 'comes back') : row.since
  const tone = row.changed ? KIT_BAND_WARN : row.ticked ? 'bg-muted' : 'hover:bg-muted/50'
  return (
    <label className={`${GRID} ${KIT_ROW_RULE} min-h-[30px] cursor-pointer ${tone}`}>
      <Checkbox checked={row.ticked} onChange={onToggle} />
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 py-1">
        <span
          title={row.fullName}
          className={row.ticked && !row.changed ? 'text-muted-foreground' : ''}
        >
          {row.name}
        </span>
        {row.yearName !== '' && <span className={KIT_SMALL}>{row.yearName}</span>}
        {note !== '' && <span className={`${KIT_SMALL} font-semibold`}>{note}</span>}
      </span>
      <span className={`${KIT_SMALL} whitespace-nowrap`}>{row.dates}</span>
      <span
        className={`text-right whitespace-nowrap tabular-nums ${fresh ? `${KIT_AMBER_NOTE} font-semibold` : KIT_SMALL}`}
      >
        {fresh ? people : row.enrolled}
      </span>
    </label>
  )
}

export function CancellationMode({
  year,
  marks,
  onMarks,
  onLeave,
}: {
  readonly year: number
  readonly marks: Marks
  readonly onMarks: (next: Marks) => void
  readonly onLeave: () => void
}) {
  const read = useCancelledSessions(year)
  const save = useMarkCancelled()
  return (
    <QueryGuard
      isLoading={read.isLoading}
      error={read.data === undefined ? read.error : null}
      data={read.data}
      label="sessions"
      onRetry={() => void read.refetch()}
    >
      {({ sessions }) => {
        const { camp, other } = markGroups(sessions, marks, year)
        const rows = [...camp, ...other].flatMap((g) => g.rows)
        const writes = markWrites(rows)
        const list = (group: MarkGroup) =>
          group.rows.map((row) => (
            <Row
              key={row.cm_id}
              row={row}
              onToggle={() => {
                if (!save.isPending) onMarks(toggleMark(marks, row))
              }}
            />
          ))
        const handleSave = async () => {
          try {
            await save.mutateAsync({ year, sessions: writes })
          } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Could not save the cancelled sessions')
            return
          }
          toast.success(
            `Saved. ${String(writes.length)} ${writes.length === 1 ? 'session' : 'sessions'} changed`
          )
          onLeave()
        }
        if (rows.length === 0) return <StateLine>No sessions found for {year}.</StateLine>
        return (
          <>
            <div className="grid gap-x-8 gap-y-4 min-[1180px]:grid-cols-[minmax(0,1.18fr)_minmax(0,1fr)]">
              {camp.length > 0 && (
                <div>
                  <Head>Session</Head>
                  {camp.map((group) => (
                    <div key={group.label}>
                      <div className={`${KIT_PANEL_HEAD} px-1.5 pt-0.5`}>{group.label}</div>
                      {list(group)}
                    </div>
                  ))}
                </div>
              )}
              <div>
                {other.map((group) => (
                  <div key={group.label} className="mb-2">
                    <Head>{group.label}</Head>
                    {list(group)}
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={KIT_BTN}
                disabled={writes.length === 0 || save.isPending}
                onClick={() => void handleSave()}
              >
                {save.isPending ? 'Saving…' : 'Save'}
              </button>
              <button
                type="button"
                className={KIT_BTN2}
                disabled={save.isPending}
                onClick={onLeave}
              >
                Leave without saving
              </button>
              {writes.length > 0 && (
                <span className={KIT_AMBER_NOTE}>
                  {writes.length} {writes.length === 1 ? 'change' : 'changes'} not saved
                </span>
              )}
              <span className={KIT_SMALL}>{stillEnrolled(rows)}</span>
            </div>
          </>
        )
      }}
    </QueryGuard>
  )
}
