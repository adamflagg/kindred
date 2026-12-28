/** The card's two columns of sessions: camp, quests and teens with their grades; weekends and the rest with a goal and a fee. */
import { useState } from 'react'

import { FoldToggle } from '../../../kit/FoldRow'
import { NumberBox } from '../../../kit/NumberBox'
import { StatusPill } from '../../../kit/Pills'
import { Picker } from '../../../kit/Picker'
import { KIT_PANEL_HEAD, KIT_ROW_RULE, KIT_SMALL, KIT_TH_GREY } from '../../../kit/tokens'
import { formatGradeOrdinal } from '../../../utils/gradeUtils'
import type { RegistrationSection } from '../../../utils/sessionTypePredicates'
import {
  FEE_FIELDS,
  foldNames,
  type FeeField,
  type ReadOnlyReason,
  type RowField,
  type ShownRow,
  takesField,
} from './seasonSetupModel'

const CAMP_GRID = 'grid grid-cols-[minmax(0,1fr)_148px_48px_52px_92px] items-center gap-x-3'
const FEE_GRID = 'grid grid-cols-[minmax(0,1fr)_52px_84px_76px] items-center gap-x-3'
const HEAD = `${KIT_TH_GREY} border-border border-b text-xs leading-[22px] font-semibold`
const ROW = `${KIT_ROW_RULE} min-h-[30px]`
/** A box's width, shared with its heading, which sits centered over it (Adam, 2026-12-23). The "$" is outside both. */
const WIDTH = {
  max: 'w-12',
  goal: 'w-[52px]',
  campFee: 'w-[74px]',
  fee: 'w-[66px]',
  infant: 'w-[58px]',
} as const
/** `flex` centers a word wider than its box too ("Infant fee"); `text-center` would push it right. */
const boxHead = (word: string, width: string) => (
  <span className={`flex justify-center justify-self-end whitespace-nowrap ${width}`}>{word}</span>
)

const READ_ONLY_WORDS: Record<ReadOnlyReason, [string, string]> = {
  cancelled: ['Cancelled', 'Cancelled on the lodging board: shown read-only, and never saved.'],
  notRunning: [
    'Not running',
    'The approved aid rules list this session as not running: shown read-only, and never saved.',
  ],
}

const CABIN_NOT_RUNNING =
  "The approved aid rules list this session as not running: only its Max and goal can be typed. A Max of 0 is no places, and leaves its main session's Max as it is."

/** Kindred's grades start at 2nd here, as the availability rules do; 0 stands for none, which a list can't hold as null. */
const GRADES = [
  { value: 0, label: '–' },
  ...Array.from({ length: 11 }, (_, i) => ({ value: i + 2, label: formatGradeOrdinal(i + 2) })),
]

type Change = (rowKey: string, field: RowField, value: number | null) => void
interface RowProps {
  readonly row: ShownRow
  readonly onChange: Change
}

/** A row's name, what this year calls it, and its marks. Each wraps to the next line whole, never mid-phrase. */
function NameCell({ row }: { readonly row: ShownRow }) {
  const filled = [...new Set(Object.values(row.filledFrom))]
  const onlyFilled =
    filled.length > 0 &&
    FEE_FIELDS.every((f) => row.filledFrom[f] !== undefined || row.values[f] === row.stored[f])
  return (
    <div
      className={`flex min-w-0 flex-wrap items-baseline gap-x-1.5 py-1 ${row.goalOnly === 'bmitzvah' ? 'pl-3' : ''}`}
    >
      <span title={row.fullName}>{row.name}</span>
      {row.yearName !== '' && <span className={KIT_SMALL}>{row.yearName}</span>}
      {row.key === 'type_bmitzvah' && row.sessions > 1 && (
        <span className={KIT_SMALL}>one fee for all {row.sessions} sessions</span>
      )}
      {row.goalOnly === 'hebrew' && row.sessions > 1 && (
        <span className={KIT_SMALL}>one goal for all {row.sessions} classes</span>
      )}
      {filled.length > 0 && <span className={KIT_SMALL}>filled from {filled.join(' and ')}</span>}
      {row.readOnly !== null && (
        <StatusPill
          tone="muted"
          title={
            takesField(row, 'capacity_override')
              ? CABIN_NOT_RUNNING
              : READ_ONLY_WORDS[row.readOnly][1]
          }
        >
          {READ_ONLY_WORDS[row.readOnly][0]}
        </StatusPill>
      )}
      {row.feesDiffer && (
        <StatusPill
          tone="amber"
          title="These sessions hold different fees. The row shows one of them; a save writes it to them all."
        >
          fees differ
        </StatusPill>
      )}
      {row.noWeekend && (
        <StatusPill
          tone="amber"
          title="This Adult Reg has no Family Camp weekend in CampMinder to take its fee from, so it keeps its own box."
        >
          matches no weekend
        </StatusPill>
      )}
      {/* A row holding only fills has its source's problem: say it once, where staff are typing. */}
      {row.problem !== null && !onlyFilled && (
        <p className="basis-full text-xs text-red-600 dark:text-red-400">{row.problem}</p>
      )}
    </div>
  )
}

function FeeBox({
  row,
  field,
  word,
  width,
  onChange,
}: RowProps & { readonly field: FeeField; readonly word: string; readonly width: string }) {
  return (
    <NumberBox
      label={`${row.name} ${word}`}
      kind="dollars"
      value={row.values[field]}
      filled={row.filledFrom[field] !== undefined}
      disabled={row.readOnly !== null || row.feesLocked}
      title={row.feesLocked ? 'Round 1 has posted: a fee already set is read-only.' : undefined}
      onChange={(value) => {
        onChange(row.key, field, value)
      }}
      className={width}
    />
  )
}

function CountBox({
  row,
  field,
  word,
  width,
  onChange,
}: RowProps & {
  readonly field: 'capacity_override' | 'participant_goal'
  readonly word: string
  readonly width: string
}) {
  return (
    <NumberBox
      label={`${row.name} ${word}`}
      value={row.values[field]}
      disabled={!takesField(row, field)}
      onChange={(value) => {
        onChange(row.key, field, value)
      }}
      className={width}
    />
  )
}

const GoalBox = (props: RowProps) => (
  <CountBox {...props} field="participant_goal" word="Goal" width={WIDTH.goal} />
)

function CampRow({ row, onChange }: RowProps) {
  const off = row.readOnly !== null
  const grade = (field: 'min_grade' | 'max_grade', word: string) => (
    <span className="w-[66px]">
      <Picker
        label={`${row.name} ${word}`}
        value={row.values[field] ?? 0}
        options={GRADES}
        disabled={off}
        fill
        onChange={(value) => {
          onChange(row.key, field, value === 0 ? null : value)
        }}
      />
    </span>
  )
  return (
    <div data-row={row.key} className={`${CAMP_GRID} ${ROW}`}>
      <NameCell row={row} />
      <span className="flex items-center gap-1">
        {grade('min_grade', 'Min Grade')}
        <span className="w-2 text-center">–</span>
        {grade('max_grade', 'Max Grade')}
      </span>
      <CountBox
        row={row}
        field="capacity_override"
        word="Max"
        width={WIDTH.max}
        onChange={onChange}
      />
      <GoalBox row={row} onChange={onChange} />
      {row.feeFrom === null ? (
        <FeeBox row={row} field="price" word="Fee" width={WIDTH.campFee} onChange={onChange} />
      ) : (
        <span
          className={`${KIT_SMALL} text-right`}
          title="An AG session's fee is always its parent session's: it is never typed here and never saved."
        >
          {row.feeFrom.name === null ? 'no parent session' : `as ${row.feeFrom.name}`}
        </span>
      )}
    </div>
  )
}

function FeeRow({ row, onChange }: RowProps) {
  return (
    <div data-row={row.key} className={`${FEE_GRID} ${ROW}`}>
      <NameCell row={row} />
      {row.takesGoal ? <GoalBox row={row} onChange={onChange} /> : <span />}
      {row.goalOnly !== null ? null : row.section === 'family' ? (
        <>
          <FeeBox
            row={row}
            field="family_rate_standard"
            word="Fee"
            width={WIDTH.fee}
            onChange={onChange}
          />
          <FeeBox
            row={row}
            field="family_rate_infant"
            word="Infant fee"
            width={WIDTH.infant}
            onChange={onChange}
          />
        </>
      ) : (
        <FeeBox row={row} field="price" word="Fee" width={WIDTH.fee} onChange={onChange} />
      )}
    </div>
  )
}

const CAMP_SECTIONS: ReadonlyArray<[RegistrationSection, string]> = [
  ['summer', 'Summer'],
  ['quest', 'Quests'],
  ['teen', 'Teen Programs'],
]
const holdsStoredFee = (row: ShownRow) => FEE_FIELDS.some((f) => row.stored[f] !== null)

export function SessionColumns({
  rows,
  onChange,
}: {
  readonly rows: readonly ShownRow[]
  readonly onChange: Change
}) {
  const [foldOpen, setFoldOpen] = useState(false)
  const inSection = (section: RegistrationSection) => rows.filter((r) => r.section === section)
  const camp = CAMP_SECTIONS.map(([section, label]) => ({
    label,
    rows: inSection(section),
  })).filter((s) => s.rows.length > 0)
  const family = inSection('family')
  const bayArea = rows.filter((r) => r.key === 'type_bmitzvah' || r.goalOnly !== null)
  const downTheMountain = inSection('downTheMountain').filter((r) => !bayArea.includes(r))
  // By the STORED fee, so a box does not move out from under the hand typing in it.
  const other = [...inSection('adult'), ...bayArea, ...downTheMountain.filter(holdsStoredFee)]
  const noFee = downTheMountain.filter((r) => !holdsStoredFee(r))
  const feeRow = (row: ShownRow) => <FeeRow key={row.key} row={row} onChange={onChange} />

  return (
    <div className="grid gap-x-8 gap-y-4 min-[1180px]:grid-cols-[minmax(0,1.18fr)_minmax(0,1fr)]">
      {camp.length > 0 && (
        <div>
          <div className={`${CAMP_GRID} ${HEAD}`}>
            <span>Session</span>
            <span className="text-center">Grades</span>
            {boxHead('Max', WIDTH.max)}
            {boxHead('Goal', WIDTH.goal)}
            {boxHead('Fee', WIDTH.campFee)}
          </div>
          {camp.map((section) => (
            <div key={section.label}>
              <div className={`${KIT_PANEL_HEAD} pt-0.5`}>{section.label}</div>
              {section.rows.map((row) => (
                <CampRow key={row.key} row={row} onChange={onChange} />
              ))}
            </div>
          ))}
        </div>
      )}
      <div>
        {family.length > 0 && (
          <div className="mb-2">
            <div className={`${FEE_GRID} ${HEAD}`}>
              <span>Family Camp</span>
              {boxHead('Goal', WIDTH.goal)}
              {boxHead('Fee', WIDTH.fee)}
              {boxHead('Infant fee', WIDTH.infant)}
            </div>
            {family.map(feeRow)}
            {family.some((r) => r.hasAdultReg) && (
              <p className={`${KIT_SMALL} py-1`}>
                Adult Reg always pays its weekend&apos;s fee, so it has no box.
              </p>
            )}
          </div>
        )}
        {other.length > 0 && (
          <div className="mb-2">
            <div className={`${FEE_GRID} ${HEAD}`}>
              <span>Adult weekends, B*Mitzvah and Hebrew</span>
              {boxHead('Goal', WIDTH.goal)}
              {boxHead('Fee', WIDTH.fee)}
            </div>
            {other.map(feeRow)}
          </div>
        )}
        {noFee.length > 0 && (
          <div className="text-[12.5px]">
            <FoldToggle
              open={foldOpen}
              onToggle={() => {
                setFoldOpen(!foldOpen)
              }}
            >
              No fee set ({noFee.length})
            </FoldToggle>{' '}
            <span className={KIT_SMALL}>{foldNames(noFee)}</span>
            {foldOpen && noFee.map(feeRow)}
          </div>
        )}
      </div>
    </div>
  )
}
