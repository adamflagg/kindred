import { useMemo, useState, type ReactNode } from 'react'
import { Receipt as ReceiptIcon } from 'lucide-react'

import type { ApiAidHouseholdRequest } from '../../../types/api-types'
import { formatExactMoney, formatMoney } from '../../../kit/money'
import { NEGATIVE_INK } from '../../../kit/moneyInk'
import type { AidView } from '../view/asOf'
import { BINDING_TEXT } from '../../../kit/kitStyles'
import { SwitchButton, SWITCH_WELL } from '../../../kit/SwitchButton'
import { ReceiptLabelLine } from '../receipt/ReceiptSentence'
import {
  bindingPhrase,
  receiptSections,
  stepHow,
  stepIsNegativeMoney,
  stepValue,
  type AidTraceStep,
  type ReceiptSection,
} from '../receipt/receiptModel'
import { ReceiptChipLine } from './ReceiptChipLine'
import { Chip } from '../../../kit/Chip'
import { HH_DETAILS_BUTTON, HH_NOTE } from '../../../kit/kitStyles'
import {
  HH_DIFF_ADD,
  HH_DIFF_DEL,
  HH_LINE_CHANGED,
  HH_LINE_GONE,
  HH_RECEIPT_COLUMNS,
  HH_RECEIPT_LINE,
  HH_RECEIPT_SECTION,
  HH_RECEIPT_TOTAL,
} from './householdStyles'
import {
  diffMarks,
  receiptVersions,
  versionCompareWords,
  type LineDiff,
  type LineMark,
  type ReceiptVersion,
} from './receiptVersions'

const MARK_CLASS: Readonly<Record<LineMark, string>> = {
  same: 'hover:bg-muted/40',
  changed: HH_LINE_CHANGED,
  new: HH_LINE_CHANGED,
  gone: HH_LINE_GONE,
  // A posted round's worked-out line: muted, since the lock line is what counts.
  superseded: 'text-muted-foreground hover:bg-muted/40',
}

/** The value as this version has it, struck and replaced where it moved (the weekend diff grammar). */
function LineValue({ step, diff }: { step: AidTraceStep; diff: LineDiff }) {
  const now = stepValue(step, diff.exact ? formatExactMoney : formatMoney)
  if (diff.mark === 'gone') return <del className={HH_DIFF_DEL}>{diff.was}</del>
  if (diff.mark === 'changed')
    return (
      <>
        <del className={HH_DIFF_DEL}>{diff.was}</del>
        <ins className={`${HH_DIFF_ADD} ml-1.5`}>{now}</ins>
      </>
    )
  if (diff.mark === 'new') return <ins className={HH_DIFF_ADD}>{now}</ins>
  return diff.mark === 'same' && stepIsNegativeMoney(step) ? (
    <span className={NEGATIVE_INK}>{now}</span>
  ) : (
    <>{now}</>
  )
}

function Line({
  step,
  diff,
  trace,
  total = false,
  matchFund,
}: {
  step: AidTraceStep
  diff: LineDiff
  trace: readonly AidTraceStep[]
  total?: boolean
  matchFund?: string | null | undefined
}) {
  const [how, setHow] = useState(false)
  const limit = diff.mark === 'gone' ? null : bindingPhrase(step)
  return (
    <button
      type="button"
      data-mark={diff.mark}
      onClick={() => setHow(!how)}
      className={`${total ? HH_RECEIPT_TOTAL : HH_RECEIPT_LINE} ${MARK_CLASS[diff.mark]}`}
    >
      <span>
        {step.label}
        {diff.mark === 'new' && (
          <Chip
            shape="r-1x0-10.5-b+align-1+border+border-current"
            tone="nobg.green-700.d-nobg.green-300"
            className="ml-1.5"
          >
            new
          </Chip>
        )}
        {diff.mark === 'gone' && (
          <Chip
            shape="r-1x0-10.5-b+align-1+border+border-current"
            tone="nobg.red-600.d-nobg.red-400"
            className="ml-1.5"
          >
            gone
          </Chip>
        )}
      </span>
      <span className="text-right whitespace-nowrap tabular-nums">
        <LineValue step={step} diff={diff} />
      </span>
      {limit && (
        <span className={`${BINDING_TEXT} col-span-2 text-[11px] leading-tight font-normal`}>
          {limit}
        </span>
      )}
      {how && (
        <span className="text-muted-foreground col-span-2 text-xs font-normal">
          {stepHow(step, trace, matchFund)}
        </span>
      )}
    </button>
  )
}

/** The mock's three columns: Income and Tier | Cost and Round 1 | the later rounds and the total. */
const FIRST_COLUMNS: ReadonlyArray<readonly string[]> = [
  ['Income', 'Tier'],
  ['Cost', 'Round 1'],
]

/**
 * One version laid out across the card (the mock's .hrc), every line marked against the version
 * before it. A line only the earlier version had stays, struck, so nothing vanishes unmarked.
 */
function ReceiptColumns({
  trace,
  prev,
  marks,
  matchFund,
}: {
  trace: readonly AidTraceStep[]
  prev: readonly AidTraceStep[] | null
  marks: ReadonlyMap<string, LineDiff>
  matchFund?: string | null | undefined
}) {
  const gone = (prev ?? []).filter((step) => marks.get(step.key)?.mark === 'gone')
  const sections = receiptSections([...trace, ...gone])
  const placed = new Set(FIRST_COLUMNS.flat())
  const columns: ReceiptSection[][] = [
    ...FIRST_COLUMNS.map((names) => sections.filter((s) => names.includes(s.name))),
    sections.filter((s) => !placed.has(s.name)),
  ]
  const diffOf = (step: AidTraceStep): LineDiff =>
    marks.get(step.key) ?? { mark: 'same', was: null }
  const contextOf = (step: AidTraceStep) => (gone.includes(step) ? (prev ?? []) : trace)
  return (
    <div className={HH_RECEIPT_COLUMNS}>
      {columns.map((column, index) => (
        <div key={index} className="min-w-0 pt-1 pb-1.5">
          {column.map((section) => {
            // The total closes the last column as its own bold line (the mock's .tot), unheaded.
            const steps = section.steps.filter((step) => step.key !== 'total')
            const total = section.steps.find((step) => step.key === 'total')
            return (
              <div key={section.name}>
                {steps.length > 0 && (
                  <>
                    <div className={HH_RECEIPT_SECTION}>{section.name}</div>
                    {steps.map((step) => (
                      <Line
                        key={step.key}
                        step={step}
                        diff={diffOf(step)}
                        trace={contextOf(step)}
                        matchFund={matchFund}
                      />
                    ))}
                  </>
                )}
                {total && (
                  <Line
                    step={total}
                    diff={diffOf(total)}
                    trace={contextOf(total)}
                    matchFund={matchFund}
                    total
                  />
                )}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

function VersionHead({
  versions,
  selected,
  prev,
  marks,
  pick,
}: {
  versions: readonly ReceiptVersion[]
  selected: ReceiptVersion
  prev: ReceiptVersion | null
  marks: ReadonlyMap<string, LineDiff>
  pick: (key: string) => void
}) {
  const words = versionCompareWords(marks)
  let compare: ReactNode
  if (prev !== null) {
    compare = (
      <>
        Compared with <b className="text-foreground">{prev.name}</b>: {words}
        {words !== 'nothing changed' && (
          <>
            {' · '}
            <del className={HH_DIFF_DEL}>old</del> <ins className={HH_DIFF_ADD}>new</ins>
          </>
        )}
      </>
    )
  } else {
    compare =
      versions.length > 1 ? 'The first version: nothing before it to compare' : 'One version so far'
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
      {versions.length > 1 && (
        <div className={SWITCH_WELL.raised}>
          {versions.map((version) => {
            const on = version === selected
            return (
              <SwitchButton
                key={version.key}
                look="raised-lead"
                on={on}
                type="button"
                // A test handle (the switcher is queried by which version is picked).
                aria-pressed={on}
                onClick={() => pick(version.key)}
                lead={version.name}
              >
                {version.date !== null && <span>{version.date}</span>}
                {version.total !== null && <span className="tabular-nums">{version.total}</span>}
              </SwitchButton>
            )
          })}
        </div>
      )}
      <span className={`${HH_NOTE} ml-auto text-xs`}>{compare}</span>
    </div>
  )
}

/** The header's toggle beside the cost (the mock's .btn.sm): a receipt icon, Show or Hide Details. */
export function ReceiptDetailsButton({
  request,
  open,
  onToggle,
}: {
  request: ApiAidHouseholdRequest
  open: boolean
  onToggle: () => void
}) {
  if (request.receipts.length === 0) return null
  return (
    <button type="button" className={HH_DETAILS_BUTTON} onClick={onToggle}>
      <ReceiptIcon className="h-3.5 w-3.5" />
      {open ? 'Hide Details' : 'Show Details'}
    </button>
  )
}

/**
 * A request card's receipt (household-v3 section 1 (B), placed per household-v4 section 1 (B)): its
 * label and its one line of chips always on top; opened from the header, the switcher across its
 * versions (each round as posted, then the live one, the current one picked) and the picked
 * version's columns, diffed inline against the one before it, open below the line.
 */
export function ReceiptVersions({
  request,
  view,
  open,
}: {
  request: ApiAidHouseholdRequest
  view: AidView
  open: boolean
}) {
  const versions = useMemo(() => receiptVersions(request.receipts), [request.receipts])
  // The picked version's key; null (or a key a refetch dropped) is the current one.
  const [picked, setPicked] = useState<string | null>(null)
  // Folded, the card shows the current receipt again.
  if (!open && picked !== null) setPicked(null)
  const at = versions.findIndex((version) => version.key === picked)
  const index = at === -1 ? versions.length - 1 : at
  const selected = versions[index]
  const prev = index > 0 ? (versions[index - 1] ?? null) : null
  const marks = useMemo(
    () => (selected ? diffMarks(prev?.receipt.trace ?? null, selected.receipt.trace) : new Map()),
    [selected, prev]
  )
  if (selected === undefined) return null
  return (
    <div className="space-y-1.5">
      <ReceiptLabelLine label={selected.receipt.label} view={view} />
      {/* household-v4 section 2 (B): one line of chips, the Total pinned right. */}
      <ReceiptChipLine trace={selected.receipt.trace} />
      {open && (
        <>
          <VersionHead
            versions={versions}
            selected={selected}
            prev={prev}
            marks={marks}
            pick={setPicked}
          />
          <ReceiptColumns
            trace={selected.receipt.trace}
            prev={prev?.receipt.trace ?? null}
            marks={marks}
            matchFund={request.row.rounds.find((r) => r.round === 1)?.match_fund_name}
          />
        </>
      )}
    </div>
  )
}
