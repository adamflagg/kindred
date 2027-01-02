/** "Copy from 2026": what to bring over from last year, ticked by group, and each value behind a link. */
import { useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowRight } from 'lucide-react'

import { Checkbox } from '../../../kit/Checkbox'
import { EditorActions, EditorForm } from '../../../kit/EditorLayout'
import { LoadError } from '../../../kit/QueryGuard'
import { LoadingBlock } from '../../../kit/States'
import { TABLE_LOOK, airy } from '../../../kit/tableLooks'
import {
  KIT_AMBER_NOTE,
  KIT_BTN,
  KIT_BTN2,
  KIT_CARD_HEADING,
  KIT_LINK_SM,
  KIT_SMALL,
} from '../../../kit/tokens'
import {
  leftOutPairs,
  type PopulatePreview,
  type PreviewPriceItem,
  type PreviewSessionItem,
} from '../populateUtils'
import {
  COPY_GROUPS,
  copyCounts,
  type CopyGroup,
  type useCopyFromLastYear,
} from './useCopyFromLastYear'

const LOOK = airy(TABLE_LOOK.list)

const GROUP_WORDS: Record<CopyGroup, string> = {
  dates: 'Registration dates',
  grades: 'Grades',
  caps: 'Max',
  goals: 'Goals',
  fees: "Last year's fees",
}
/**
 * Owner: the fees (2026-12-21) and the Maxes (2026-12-23) start unticked. Both are often decided later than the rest,
 * and an old one passes for a new one.
 */
const TICKED: ReadonlySet<CopyGroup> = new Set(['dates', 'grades', 'goals'])

const sessionsWord = (n: number) => `${String(n)} ${n === 1 ? 'session' : 'sessions'}`

/** What a group's tick would bring: "16 sessions, and Limited at · 2 already set". */
function caption(
  group: CopyGroup,
  preview: PopulatePreview,
  ticked: ReadonlySet<CopyGroup>,
  lastYear: number,
  leavesDeadline: boolean
): string {
  if (group === 'dates' && leavesDeadline)
    return `${caption(group, preview, ticked, lastYear, false)} · aid deadline not copied`
  if (group === 'fees' && preview.pricesLocked) return 'locked: Round 1 has posted'
  const blank = copyCounts(preview, ticked)[group]
  const threshold = group === 'grades' && preview.threshold !== undefined ? 1 : 0
  const leftOut = leftOutPairs(preview, ticked)
  const items =
    {
      dates: preview.registrationDates,
      grades: preview.gradeItems,
      caps: preview.capItems,
      goals: preview.budgetItems,
      fees: preview.priceItems,
    }[group].length + threshold
  const all = items - (group === 'caps' || group === 'goals' ? leftOut[group].size : 0)
  if (all === 0)
    return items > 0 || (group === 'fees' && preview.priceSkipped.length > 0)
      ? 'none to copy'
      : `nothing in ${String(lastYear)}`
  if (blank === 0) return 'already set'
  const limited = group === 'grades' && preview.threshold?.existingValue === null
  const words = {
    dates: `${String(blank)}, moved on one year`,
    grades: [
      ...(blank > (limited ? 1 : 0) ? [sessionsWord(blank - (limited ? 1 : 0))] : []),
      ...(limited ? ['Limited at'] : []),
    ].join(', and '),
    caps: sessionsWord(blank),
    goals: sessionsWord(blank),
    fees: `${sessionsWord(blank)}, at ${String(lastYear)} amounts`,
  }[group]
  return blank === all ? words : `${words} · ${String(all - blank)} already set`
}

export function CopyPanel({
  year,
  source,
  busy,
  onCopy,
  onCancel,
}: {
  readonly year: number
  readonly source: ReturnType<typeof useCopyFromLastYear>
  /** A save or a copy is under way. */
  readonly busy: boolean
  readonly onCopy: (groups: ReadonlySet<CopyGroup>) => void
  readonly onCancel: () => void
}) {
  const lastYear = year - 1
  const [ticked, setTicked] = useState(TICKED)
  const [detail, setDetail] = useState(false)
  const { preview, failure } = source
  const cancel = (
    <button type="button" className={KIT_BTN2} disabled={busy} onClick={onCancel}>
      Cancel
    </button>
  )
  const title = (
    <>
      Copy from {lastYear}{' '}
      <span className={`${KIT_SMALL} ml-1 font-normal`}>
        Fills blanks only. Nothing already set for {year} changes, except a cancelled session&apos;s
        shared fee.
      </span>
    </>
  )

  if (preview === null)
    return (
      <EditorForm onWhite title={title} actions={<EditorActions>{cancel}</EditorActions>}>
        {failure === null ? (
          <LoadingBlock>Loading last year&apos;s values...</LoadingBlock>
        ) : (
          <LoadError
            frame={false}
            label={failure.label}
            error={failure.error}
            onRetry={() => void failure.retry()}
          />
        )}
      </EditorForm>
    )

  const counts = copyCounts(preview, ticked)
  const leftOut = leftOutPairs(preview, ticked)
  const groups = new Set(COPY_GROUPS.filter((g) => ticked.has(g) && counts[g] > 0))
  /** What a group leaves out is said with it ticked, or when it has nothing to tick for. */
  const says = (g: CopyGroup) => groups.has(g) || counts[g] === 0
  const leftOutGoals = says('goals') ? [...leftOut.goals] : []
  const leftOutCaps = says('caps') ? [...leftOut.caps] : []
  const count = [...groups].reduce((n, g) => n + counts[g], 0)
  const { unmatchedSessionNames } = preview.summary
  // Most seasons type no Max, so a line for them would say nothing.
  const offered = COPY_GROUPS.filter((g) => g !== 'caps' || preview.capItems.length > 0)

  return (
    <EditorForm
      onWhite
      title={title}
      actions={
        <EditorActions>
          <button
            type="button"
            className={KIT_BTN}
            disabled={busy || count === 0}
            onClick={() => {
              onCopy(groups)
            }}
          >
            {preview.summary.toCreate === 0
              ? 'Nothing to Copy'
              : `Copy ${String(count)} ${count === 1 ? 'Value' : 'Values'}`}
          </button>
          {cancel}
          <button
            type="button"
            className={KIT_LINK_SM}
            aria-expanded={detail}
            onClick={() => {
              setDetail(!detail)
            }}
          >
            {detail ? 'Hide each value' : 'See each value ›'}
          </button>
        </EditorActions>
      }
    >
      <div className="space-y-1">
        {offered.map((group) => (
          <label key={group} className="flex w-fit items-center gap-2 text-[13px] leading-5">
            <Checkbox
              checked={groups.has(group)}
              disabled={counts[group] === 0}
              onChange={() => {
                const next = new Set(ticked)
                if (!next.delete(group)) next.add(group)
                setTicked(next)
              }}
            />
            {GROUP_WORDS[group]}
            <span className={KIT_SMALL}>
              {caption(group, preview, ticked, lastYear, source.leavesDeadline)}
            </span>
          </label>
        ))}
      </div>
      {unmatchedSessionNames.length > 0 && (
        <p className={`${KIT_AMBER_NOTE} mt-1`}>
          Not matched to a {lastYear} session: {unmatchedSessionNames.join(', ')}
        </p>
      )}
      {says('fees') && preview.priceSkipped.length > 0 && (
        <div className={`${KIT_AMBER_NOTE} mt-1`}>
          Not copied, set these fees yourself:
          <ul className={`${KIT_SMALL} ml-5 list-disc`}>
            {preview.priceSkipped.map((s) => (
              <li key={s.sessionName}>
                {s.sessionName}: {s.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* The save refuses a Max below its goal (#2942). Shown as the fees' list is. */}
      {leftOutGoals.length + leftOutCaps.length > 0 && (
        <div className={`${KIT_AMBER_NOTE} mt-1`}>
          Not copied:
          <ul className={`${KIT_SMALL} ml-5 list-disc`}>
            {leftOutGoals.map(([item, max]) => (
              <li key={item.newConfigKey}>
                {`${item.sessionName}: goal ${held(item.previousValue, 'participant_goal')} is above this year's Max, ${String(max)}`}
              </li>
            ))}
            {leftOutCaps.map(([item, goal]) => (
              <li key={item.newConfigKey}>
                {`${item.sessionName}: Max ${held(item.previousValue, 'capacity_override')} is below this year's goal, ${String(goal)}`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {detail && <EachValue preview={preview} year={year} />}
    </EditorForm>
  )
}

/** A table per group: every value last year holds, whatever is ticked. */
function EachValue({
  preview,
  year,
}: {
  readonly preview: PopulatePreview
  readonly year: number
}) {
  return (
    <div className="mt-2 space-y-3">
      {preview.registrationDates.length > 0 && (
        <Section title={GROUP_WORDS.dates} columns={['Date', String(year - 1), '', String(year)]}>
          {preview.registrationDates.map((d) => (
            <Row key={d.key} existing={d.existingValue !== null} name={d.label}>
              <td className={`${LOOK.tdWrap} text-muted-foreground`}>{d.previousValue}</td>
              <td className={LOOK.tdWrap}>
                <ArrowRight className="text-muted-foreground h-3 w-3" />
              </td>
              <td className={LOOK.tdWrap}>{d.existingValue ?? d.newValue}</td>
            </Row>
          ))}
        </Section>
      )}
      <SessionValues title={GROUP_WORDS.grades} items={preview.gradeItems} words={gradeWords} />
      {preview.threshold !== undefined && (
        <p className={KIT_SMALL}>
          Limited at: {preview.threshold.previousValue}%
          {preview.threshold.existingValue !== null && ' (already set)'}
        </p>
      )}
      <SessionValues title={GROUP_WORDS.caps} items={preview.capItems} words={capWords} />
      <SessionValues title={GROUP_WORDS.goals} items={preview.budgetItems} words={goalWords} />
      {preview.priceItems.length > 0 && (
        <Section title={GROUP_WORDS.fees} columns={['Session', 'Match', 'Value']}>
          {preview.priceItems.map((p) => (
            <SessionRow key={p.targetCmId} item={p} existing={p.existing} value={feeWords(p)} />
          ))}
        </Section>
      )}
    </div>
  )
}

function SessionValues({
  title,
  items,
  words,
}: {
  readonly title: string
  readonly items: readonly PreviewSessionItem[]
  readonly words: (value: unknown) => string
}) {
  if (items.length === 0) return null
  return (
    <Section title={title} columns={['Session', 'Match', 'Value']}>
      {items.map((item) => (
        <SessionRow
          key={item.newConfigKey}
          item={item}
          existing={item.existingValue !== null}
          value={words(item.previousValue)}
        />
      ))}
    </Section>
  )
}

function Section({
  title,
  columns,
  children,
}: {
  readonly title: string
  readonly columns: readonly string[]
  readonly children: ReactNode
}) {
  return (
    <div>
      <h4 className={KIT_CARD_HEADING}>{title}</h4>
      <table className={LOOK.table}>
        <thead>
          <tr>
            {[...columns, 'Status'].map((c) => (
              <th key={c} className={LOOK.th}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

function Row({
  name,
  existing,
  children,
}: {
  readonly name: ReactNode
  readonly existing: boolean
  readonly children: ReactNode
}) {
  return (
    <tr className={`${LOOK.rowMid} ${existing ? 'opacity-50' : ''}`}>
      <td className={`${LOOK.tdWrap} font-medium`}>{name}</td>
      {children}
      <td className={LOOK.tdWrap}>
        {existing ? (
          <span className="text-muted-foreground text-xs">already set</span>
        ) : (
          <span className="text-forest-600 dark:text-forest-400 text-xs">new</span>
        )}
      </td>
    </tr>
  )
}

function SessionRow({
  item,
  existing,
  value,
}: {
  readonly item: PreviewSessionItem | PreviewPriceItem
  readonly existing: boolean
  readonly value: string
}) {
  const alias = item.matchType === 'alias'
  return (
    <Row
      existing={existing}
      name={
        <>
          {item.sessionName}
          {alias && item.previousSessionName !== null && (
            <div className="text-muted-foreground text-xs font-normal">
              (was {item.previousSessionName})
            </div>
          )}
        </>
      }
    >
      <td className={LOOK.tdWrap}>
        {alias ? (
          <span className="text-xs text-amber-600 dark:text-amber-400">
            <AlertTriangle className="mr-1 inline h-3 w-3" />
            alias
          </span>
        ) : (
          <span className="text-forest-600 dark:text-forest-400 text-xs">exact</span>
        )}
      </td>
      <td className={`${LOOK.tdWrap} text-muted-foreground text-xs`}>{value}</td>
    </Row>
  )
}

const held = (value: unknown, key: string) =>
  String((value as Record<string, number | null> | null)?.[key] ?? '?')
const gradeWords = (value: unknown) =>
  `Grades ${held(value, 'min_grade')}–${held(value, 'max_grade')}`
const capWords = (value: unknown) => `Max: ${held(value, 'capacity_override')}`
const goalWords = (value: unknown) => `Goal: ${held(value, 'participant_goal')}`
function feeWords({ previous: p }: PreviewPriceItem): string {
  const dollars = (n: number | null) => `$${n?.toLocaleString('en-US') ?? '?'}`
  return p.price === null
    ? `Fee ${dollars(p.family_rate_standard)}, infant fee ${dollars(p.family_rate_infant)}`
    : dollars(p.price)
}
