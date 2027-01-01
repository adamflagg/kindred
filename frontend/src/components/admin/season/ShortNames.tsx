/**
 * What pages call each session, on the season card under its dates: a Short name and a Tiny box a session. Only the ones
 * with no short name, or that CampMinder renamed since, are listed; the rest fold away (owner's mock, 247 and 303).
 */
import { useState, type ReactNode } from 'react'

import { FoldToggle } from '../../../kit/FoldRow'
import { StatusPill } from '../../../kit/Pills'
import {
  KIT_CARD_HEADING,
  KIT_FIELD_MISSING,
  KIT_LINK_SM,
  KIT_PANEL_HEAD,
  KIT_ROW_RULE,
  KIT_SMALL,
  KIT_TEXT,
  KIT_TH_GREY,
} from '../../../kit/tokens'
import type { SeasonEdits } from './seasonSetupModel'
import {
  GROUP_COLUMNS,
  SHORT_MAX,
  exampleFor,
  fitting,
  groupOf,
  nameKey,
  needsLook,
  type NameField,
  type ShownNames,
} from './shortNamesModel'

const GRID = 'grid grid-cols-[minmax(0,1fr)_auto_200px_92px] items-center gap-x-2.5'
const COLUMNS = 'mt-1 grid gap-x-8 min-[1180px]:grid-cols-2'

type Edit = (cells: SeasonEdits) => void
interface ListProps {
  readonly list: readonly ShownNames[]
  readonly all: readonly ShownNames[]
  /** An empty short name is amber; false on a past season. */
  readonly flagMissing: boolean
  readonly onEdit: Edit
}

function Head() {
  return (
    <div
      className={`${GRID} ${KIT_TH_GREY} border-border border-b text-xs leading-[22px] font-semibold`}
    >
      <span>CampMinder&apos;s name</span>
      <span />
      <span>Short name</span>
      <span>Tiny</span>
    </div>
  )
}

function NameRow({
  s,
  all,
  flagMissing,
  onEdit,
}: {
  readonly s: ShownNames
  readonly all: ListProps['all']
  readonly flagMissing: boolean
  readonly onEdit: Edit
}) {
  const example = exampleFor(s, all)
  const nameBox = (field: NameField, word: string, value: string, wrong: boolean) => (
    <input
      type="text"
      className={`${KIT_TEXT} ${KIT_FIELD_MISSING} w-full`}
      aria-label={`${s.name} ${word}`}
      aria-invalid={wrong}
      autoComplete="off"
      placeholder={example && `like ${example[field]}`}
      value={value}
      onChange={(e) => {
        onEdit({ [nameKey(s.cm_id, field)]: { value: e.target.value } })
      }}
    />
  )
  return (
    <div className={`${GRID} ${KIT_ROW_RULE} min-h-[30px]`}>
      <span className="py-1">
        {s.name}
        {s.named_as !== '' && (
          <span className={`${KIT_SMALL} block`}>
            CampMinder called it &quot;{s.named_as}&quot; when it got this name.
          </span>
        )}
      </span>
      <span className="text-right">
        {s.short === '' && s.name.length <= SHORT_MAX && (
          <button
            type="button"
            className={`${KIT_LINK_SM} whitespace-nowrap`}
            onClick={() => {
              onEdit({ [nameKey(s.cm_id, 'short_name')]: { value: s.name } })
            }}
          >
            Use as is
          </button>
        )}
        {s.named_as !== '' && !s.changed && (
          <button
            type="button"
            className={KIT_LINK_SM}
            onClick={() => {
              onEdit({ [nameKey(s.cm_id, 'kept')]: { value: 1 } })
            }}
          >
            Keep
          </button>
        )}
        {s.kept && <span className={KIT_SMALL}>Kept</span>}
      </span>
      {nameBox(
        'short_name',
        'Short name',
        s.short,
        (flagMissing && s.short === '') || s.shortProblem !== null
      )}
      {nameBox('tiny_name', 'Tiny', s.tiny, s.tinyProblem !== null)}
      {s.problem !== null && (
        <p className="col-span-2 col-start-3 pb-[3px] text-xs text-red-600 dark:text-red-400">
          {s.problem}
        </p>
      )}
    </div>
  )
}

/** The few that need a name, in date order over two columns. */
function ShortList({ list, ...row }: ListProps) {
  const half = Math.ceil(list.length / 2)
  return (
    <div className={COLUMNS}>
      {[list.slice(0, half), list.slice(half)].map(
        (column, i) =>
          column.length > 0 && (
            <div key={i}>
              <Head />
              {column.map((s) => (
                <NameRow key={s.cm_id} s={s} {...row} />
              ))}
            </div>
          )
      )}
    </div>
  )
}

/** Many sessions, in the card's own groups. */
function GroupedList({ list, ...row }: ListProps) {
  return (
    <div className={COLUMNS}>
      {GROUP_COLUMNS.map((groups) => {
        const filled = groups
          .map((group) => ({ group, rows: list.filter((s) => groupOf(s) === group) }))
          .filter(({ rows }) => rows.length > 0)
        return (
          filled.length > 0 && (
            <div key={groups[0]}>
              <Head />
              {filled.map(({ group, rows }) => (
                <div key={group}>
                  <div className={`${KIT_PANEL_HEAD} pt-0.5`}>{group}</div>
                  {rows.map((s) => (
                    <NameRow key={s.cm_id} s={s} {...row} />
                  ))}
                </div>
              ))}
            </div>
          )
        )
      })}
    </div>
  )
}

export function ShortNames({
  sessions,
  adultReg,
  flagMissing,
  onEdit,
  end,
}: {
  readonly sessions: readonly ShownNames[]
  /** The season has Adult Reg sessions, which take their weekend's names. */
  readonly adultReg: boolean
  /** Say how many names are missing. */
  readonly flagMissing: boolean
  readonly onEdit: Edit
  /** The right end of the line: the card's Cancelled sessions button, there also when no session is left to name. */
  readonly end: ReactNode
}) {
  const [open, setOpen] = useState(false)
  if (sessions.length === 0) return <div className="mb-2 flex justify-end">{end}</div>
  // By the STORED names, so a row stays put under the hand typing in it.
  const listed = sessions.filter(needsLook)
  const rest = sessions.filter((s) => !needsLook(s))
  const missing = listed.filter((s) => s.short_name === '').length
  const toCheck = listed.length - missing
  const fits = fitting(listed)
  const lists = { all: sessions, flagMissing, onEdit }
  const adultLine = adultReg && (
    <p className={`${KIT_SMALL} py-1`}>
      Adult Reg reads its weekend&apos;s short name plus &quot;Adults&quot;, so it has no box.
    </p>
  )
  const toggle = (words: string) => (
    <span className="text-[12.5px]">
      <FoldToggle
        open={open}
        onToggle={() => {
          setOpen(!open)
        }}
      >
        {words}
      </FoldToggle>
    </span>
  )
  return (
    <div data-short-names="" className="border-border mb-2 border-b pb-2">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <h3 className={KIT_CARD_HEADING}>Short names</h3>
        {flagMissing && missing > 0 && (
          <StatusPill tone="amber">
            {missing} of {sessions.length} missing
          </StatusPill>
        )}
        {toCheck > 0 && <StatusPill tone="amber">{toCheck} to check</StatusPill>}
        <span className={KIT_SMALL}>
          {missing > 0
            ? "What pages call a session. Until one is typed, they show CampMinder's name."
            : `All ${String(sessions.length)} typed.`}
        </span>
        {listed.length === 0 && toggle('Change one')}
        <span className="ml-auto inline-flex flex-wrap items-center gap-x-3 gap-y-1">
          {fits.length > 1 && (
            <button
              type="button"
              className={KIT_LINK_SM}
              onClick={() => {
                onEdit(
                  Object.fromEntries(
                    fits.map((s) => [nameKey(s.cm_id, 'short_name'), { value: s.name }])
                  )
                )
              }}
            >
              Use CampMinder&apos;s name for the {fits.length} that fit
            </button>
          )}
          {end}
        </span>
      </div>
      {rest.length === 0 ? (
        <>
          <GroupedList {...lists} list={sessions} />
          {adultLine}
        </>
      ) : (
        <>
          {listed.length > 0 && (
            <>
              <ShortList {...lists} list={listed} />
              <div className="pt-1">
                {toggle(`The other ${String(rest.length)}, already typed`)}
              </div>
            </>
          )}
          {open && (
            <>
              <GroupedList {...lists} list={rest} />
              {adultLine}
            </>
          )}
        </>
      )}
    </div>
  )
}
