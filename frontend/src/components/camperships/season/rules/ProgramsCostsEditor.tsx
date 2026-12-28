/**
 * Programs and costs' editor (spec §5.2 J): every session of the season is a row (Off, name, fee, Group), a paired
 * Adult Reg on its weekend's and SCIT's two on one; one nobody has filed is asked about first. Fees are shown, never
 * typed. Save sends only the sections the typing changed, each with the fingerprint
 * the fresh read holds (Review Focus 8); a section someone else changed since the editor opened is never overwritten.
 */
import { Checkbox } from '../../../../kit/Checkbox'
import { useMemo, useState } from 'react'

import {
  useAidSaveRulesSections,
  useFreshAidRulesDraft,
} from '../../../../hooks/camperships/useAidRulesWrites'
import type { CatalogSession } from '../../../../hooks/camperships/useAidSessionCatalog'
import { useOverlayEscape } from '../../../../hooks/useOverlayEscape'
import type { ApiAidGroup, ApiAidRulesDraft } from '../../../../types/api-types'
import { FoldToggle } from '../../../../kit/FoldRow'
import { Picker } from '../../../../kit/Picker'
import { EditorActions } from '../../../../kit/EditorLayout'
import {
  KIT_AMBER_NOTE,
  KIT_BTN,
  KIT_BTN2,
  KIT_ROW_RULE,
  KIT_SMALL,
  KIT_TH_GREY,
} from '../../../../kit/tokens'
import { MIN_COLUMN } from './programsCostsFlow'
import { ANOTHER_SAVING, useSaveTurn } from './saveTurn'
import { flowItems, useBoxWidth } from './programsCostsLayout'
import {
  AG_WORDS,
  NOT_OPEN,
  UNFILED,
  buildContents,
  bySessionOrder,
  cardView,
  docOf,
  editKey,
  kindFor,
  layoutRows,
  notOpenNames,
  pickTarget,
  rowsOf,
  shareRows,
  withSeasonPrices,
  type CardRow,
  type CardSection,
  type EditField,
  type Edits,
  type ProgramShape,
  type ProgramsCostsDoc,
  type SeasonPrice,
  type SubSection,
} from './programsCostsModel'
import { Fig, Flow, FormulaLine, NoGroupYet, RowName } from './ProgramsCostsParts'
import { WeekendTable } from './ProgramsCostsWeekends'

const SECTIONS: readonly CardSection[] = ['programs', 'cost']
/** At Camp, then Teen Programs, then Quests: two columns then hold a season's camp rows with no sub-section cut in two. */
const EDIT_ORDER: readonly SubSection[] = ['summer', 'teen', 'quest', 'other']

/** A group's column rows, running and not running alike (a row switched off stays where it was). */
const inPlace = (rows: readonly CardRow[]): CardRow[] =>
  [...rows].sort(
    (a, b) => EDIT_ORDER.indexOf(a.sub) - EDIT_ORDER.indexOf(b.sub) || bySessionOrder(a, b)
  )

const COLUMNS = 'grid grid-cols-[22px_minmax(0,1fr)_64px_134px] items-center gap-x-3'
const COLUMN_HEAD = (
  <div
    className={`${COLUMNS} ${KIT_TH_GREY} border-border border-b text-xs leading-[22px] font-semibold`}
  >
    <span>Off</span>
    <span>Session</span>
    <span className="text-right">Fee</span>
    <span>Group</span>
  </div>
)

export function ProgramsCostsEditor({
  draft: current,
  prices,
  groups,
  sessions,
  cancelled,
  onDone,
}: {
  draft: ApiAidRulesDraft
  /** The season record's prices, shown read-only; a save never writes them. Undefined: not read (yet). */
  prices: readonly SeasonPrice[] | undefined
  groups: readonly ApiAidGroup[]
  sessions: readonly CatalogSession[]
  cancelled: ReadonlySet<number>
  onDone: (saved: ApiAidRulesDraft | null) => void
}) {
  // The draft as it was when the editor opened. `current` is the live query cache, and `fetchFresh()` writes into that
  // same key: after the "Someone else changed…" refusal it would silently become their draft, and the next Save
  // would compare against it and overwrite their change. Everything below reads the copy.
  const [draft] = useState(current)
  const save = useAidSaveRulesSections()
  const fetchFresh = useFreshAidRulesDraft()
  const [boxRef, width] = useBoxWidth()
  const [edits, setEdits] = useState<Edits>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [notOpenShown, setNotOpenShown] = useState(false)

  // What a save compares against, and what it carries through: the stored document, whose own prices are inert.
  const stored = useMemo(() => docOf(draft.document), [draft])
  const doc = useMemo(() => withSeasonPrices(stored, prices ?? []), [stored, prices])
  const opened = useMemo(
    () => cardView(doc, groups, sessions, cancelled),
    [doc, groups, sessions, cancelled]
  )
  const openedRows = useMemo(
    () => new Map(rowsOf(opened).map((r) => [r.session.cmId, r] as const)),
    [opened]
  )
  // The card as the group picks leave it: a moved row changes group at once, a checked row stays where it is.
  const typed = useMemo(() => {
    const picks: Edits = new Map([...edits].filter(([key]) => key.endsWith(':g')))
    const built = buildContents(stored, opened, sessions, picks)
    const next: ProgramsCostsDoc = {
      ...doc,
      programs:
        (built.contents.programs as Record<string, ProgramShape> | undefined) ?? doc.programs,
      cost: doc.cost,
    }
    return cardView(next, groups, sessions, cancelled)
  }, [edits, stored, doc, opened, sessions, groups, cancelled])

  const saving = save.isPending || checking
  const waiting = useSaveTurn('programs', saving)
  useOverlayEscape(true, () => {
    if (!saving) onDone(null)
  })

  const type = (key: string, value: string, original: string) => {
    setEdits((prev) => {
      const next = new Map(prev)
      if (value === original) next.delete(key)
      else next.set(key, value)
      return next
    })
  }

  const states = SECTIONS.map(
    (section) => draft.sections.find((s) => s.section === section)?.status.state ?? 'draft'
  )
  const banner =
    edits.size > 0 || states.every((s) => s === 'draft')
      ? null
      : states.includes('locked')
        ? 'Locked: a posted round read it. Saving may start a new version of it. Posted amounts stand.'
        : 'In effect: saving may start a new version, and the version in effect stays as it is until it is approved.'

  const onSave = async () => {
    setError(null)
    const built = buildContents(stored, opened, sessions, edits)
    const sections = SECTIONS.filter((s) => built.contents[s] !== undefined)
    if (sections.length === 0) {
      onDone(null)
      return
    }
    setChecking(true)
    let fresh: ApiAidRulesDraft
    try {
      fresh = await fetchFresh()
    } catch (caught) {
      setError(
        `Couldn't check the rules draft is unchanged: ${caught instanceof Error ? caught.message : String(caught)}. Nothing was saved.`
      )
      return
    } finally {
      setChecking(false)
    }
    const contents: Record<string, Record<string, unknown>> = {}
    const expected: Record<string, string> = {}
    for (const section of sections) {
      const content = built.contents[section]
      const was = draft.sections.find((s) => s.section === section)?.fingerprint
      const now = fresh.sections.find((s) => s.section === section)?.fingerprint
      if (content === undefined || !now) {
        setError("Couldn't send this save: reload the rules and try again.")
        return
      }
      if (was !== now) {
        setError(
          'Someone else changed Programs and costs in the rules draft since you opened it. Nothing was saved; your typing is kept. Cancel, then Edit… again to see their change.'
        )
        return
      }
      contents[section] = content
      expected[section] = now
    }
    try {
      onDone(
        await save.mutateAsync({
          base_version: fresh.version,
          contents,
          expected_fingerprints: expected,
        })
      )
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  const original = (cmId: number) => openedRows.get(cmId)
  const isOff = (r: CardRow) =>
    (edits.get(editKey(r.session.cmId, 'nr')) ??
      String(original(r.session.cmId)?.notRunning ?? false)) === 'true'
  /** A change to a row is a change to each of its sessions (SCIT shares one). */
  const typeRow = (r: CardRow, field: EditField, value: string) => {
    for (const { cmId } of [r.session, ...(r.also ?? [])]) {
      const was = original(cmId)
      if (was === undefined) continue
      type(editKey(cmId, field), value, field === 'g' ? was.group : String(was.notRunning))
    }
  }
  const reachable = (r: CardRow, group: string) =>
    group === r.group ||
    group === UNFILED ||
    pickTarget(doc, group, kindFor(original(r.session.cmId) ?? r, doc)) !== null

  const offBox = (r: CardRow) => (
    <Checkbox
      className="mr-auto"
      checked={isOff(r)}
      onChange={() => typeRow(r, 'nr', String(!isOff(r)))}
    />
  )
  const groupPicker = (r: CardRow) => (
    <Picker
      fill
      label="Group"
      value={r.group}
      placeholder="Choose a group"
      options={[
        ...groups.map((g) => [g.pool, g.label] as const),
        [NOT_OPEN, 'Not open to aid'] as const,
        // one filed by this edit can go back to being asked about
        ...(original(r.session.cmId)?.group === UNFILED && r.group !== UNFILED
          ? [[UNFILED, 'No group yet'] as const]
          : []),
      ].map(([value, label]) => {
        const can = reachable(r, value)
        return {
          value,
          label: can ? label : `${label} (no program prices this kind here)`,
          disabled: !can,
        }
      })}
      onChange={(picked) => typeRow(r, 'g', picked)}
    />
  )
  const row = (r: CardRow) => (
    <div
      data-testid={`pc-row-${String(r.session.cmId)}`}
      className={`${COLUMNS} ${KIT_ROW_RULE} min-h-[30px]`}
    >
      {offBox(r)}
      <RowName row={r} minimum={false} off={isOff(r)} />
      {r.kind === 'typed' ? (
        <span />
      ) : (
        <Fig testId="pc-price-t" value={r.tuition} pending={prices === undefined} off={isOff(r)} />
      )}
      {groupPicker(r)}
    </div>
  )
  const notOpenRow = (r: CardRow) => (
    <div
      data-testid={`pc-row-${String(r.session.cmId)}`}
      className={`grid grid-cols-[minmax(0,1fr)_146px] items-center gap-x-3 ${KIT_ROW_RULE} min-h-[30px]`}
    >
      <RowName row={r} minimum={false} />
      {groupPicker(r)}
    </div>
  )

  // The count is the names'. Open, the fold has a row per class time, each with its own Group: say so when that is more.
  const notOpen = notOpenNames(typed.notOpen)
  const notOpenCount =
    notOpenShown && typed.notOpen.length !== notOpen.length
      ? `${String(notOpen.length)} ${notOpen.length === 1 ? 'name' : 'names'}, ${String(typed.notOpen.length)} rows`
      : String(notOpen.length)
  let headed = false // the column names once, atop the first group drawn in columns

  return (
    <div className="mt-1.5 space-y-2" data-testid="programs-costs-editor" ref={boxRef}>
      <NoGroupYet
        rows={typed.unfiled}
        controls={(r) => (
          <>
            <span className="w-[146px]">{groupPicker(r)}</span>
            <button
              type="button"
              className={KIT_BTN2}
              disabled={!reachable(r, NOT_OPEN)}
              title={reachable(r, NOT_OPEN) ? undefined : 'No program is closed to aid this season'}
              onClick={() => typeRow(r, 'g', NOT_OPEN)}
            >
              Not Open to Aid
            </button>
          </>
        )}
      />
      {typed.groups.map((g) => {
        const { columns, weekends } = layoutRows([...g.running, ...g.notRunning])
        const inColumns = shareRows(inPlace(columns), (a, b) => isOff(a) === isOff(b))
        const items = flowItems(inColumns, g.subLabels, row)
        const head = items.length > 0 && !headed ? COLUMN_HEAD : undefined
        if (head !== undefined) headed = true
        const running = [...inColumns, ...weekends].filter((r) => !isOff(r)).length
        return (
          <div key={g.pool} data-testid={`pc-group-${g.pool}`}>
            <div className="text-muted-foreground flex flex-wrap items-baseline gap-x-2 text-xs">
              <b data-testid="pc-group-name" className="text-foreground text-[13px] font-bold">
                {g.label}
              </b>
              <span>{`· ${String(running)} running`}</span>
              {g.agCount > 0 && <span>{`· ${AG_WORDS}`}</span>}
            </div>
            {items.length > 0 && (
              <Flow items={items} width={width} minColumn={MIN_COLUMN.edit} columnHead={head} />
            )}
            {weekends.some((r) => r.kind === 'per_person') && (
              <FormulaLine adultReg={weekends.some((r) => r.adultRegs.length > 0)} />
            )}
            {weekends.length > 0 && (
              <WeekendTable
                rows={weekends}
                pending={prices === undefined}
                feesUnknown={prices === undefined}
                editing={{ off: isOff, box: offBox, group: groupPicker }}
              />
            )}
          </div>
        )
      })}
      {typed.notOpen.length > 0 && (
        <div data-testid="pc-group-none">
          <div className="flex min-w-0 items-baseline gap-x-1.5 text-[13px]">
            <FoldToggle open={notOpenShown} onToggle={() => setNotOpenShown((open) => !open)}>
              Not open to aid
            </FoldToggle>
            <span className={KIT_SMALL}>
              {`(${notOpenCount}) `}
              {notOpen.map((n) => n.name).join(' · ')}
            </span>
          </div>
          {notOpenShown && (
            <Flow
              items={flowItems(typed.notOpen, false, notOpenRow)}
              width={width}
              minColumn={MIN_COLUMN.edit}
            />
          )}
        </div>
      )}
      <EditorActions>
        <button
          type="button"
          className={KIT_BTN}
          disabled={saving || waiting || edits.size === 0}
          title={waiting && !saving ? ANOTHER_SAVING : undefined}
          onClick={() => void onSave()}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className={KIT_BTN2} disabled={saving} onClick={() => onDone(null)}>
          Cancel
        </button>
        {/* Owner 10-09 (§24 one-row footer): what is being edited, and the lock sentence, ride the footer line. */}
        <span
          className={`${KIT_SMALL} shrink-0 font-semibold whitespace-nowrap`}
        >{`Editing Programs and costs in the rules draft (v${String(draft.version)})`}</span>
        <span className={`${KIT_SMALL} shrink-0`}>Esc cancels</span>
        <span className={`${KIT_SMALL} shrink-0`}>Off: not running this season</span>
        {banner !== null && (
          <span className={`${KIT_SMALL} min-w-0 truncate`} title={banner}>
            {banner}
          </span>
        )}
        {error !== null && (
          <span className={`${KIT_AMBER_NOTE} min-w-0 truncate`} title={error}>
            {error}
          </span>
        )}
      </EditorActions>
    </div>
  )
}
