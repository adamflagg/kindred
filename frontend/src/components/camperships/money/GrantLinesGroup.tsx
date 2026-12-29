import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router'

import { useAidGrants } from '../../../hooks/camperships/useAidGrants'
import { useAidSessionRecords } from '../../../hooks/camperships/useAidSessionNames'
import type { ApiAidNeedsCamper } from '../../../types/api-types'
import { BulkGrantDialog } from '../grants/BulkGrantDialog'
import { NeedsCamperPanel } from '../grants/NeedsCamperPanel'
import {
  grantLineCell,
  grantLineWords,
  grantPlan,
  needsKey,
  singleSuggestion,
} from '../grants/needsModel'
import { evidenceLines, suggestionCell, suggestionShort } from '../grants/placeModel'
import { HouseholdLabelText } from '../household/HouseholdLabel'
import { DataTable, type DataColumn } from '../../../kit/DataTable'
import { aidHref, type AidView } from '../view/asOf'
import { KIT_BTN, KIT_BTN2, KIT_LINK_CELL, KIT_SMALL } from '../../../kit/tokens'
import { familyLabel } from './familyLabel'
import { formatExactMoney } from '../../../kit/money'
import { Money } from '../../../kit/MoneyText'
import { hiddenTicks } from '../requests/ticks'
import { labelWords } from '../household/householdModel'
import { GRANT_DOES, grantLinesFor, grantLinesMatching, grantSearch } from './toPlaceModel'
import { GroupDoes, GroupHeading } from './ToPlaceParts'

/** The page's one walk over both tables: which grant line is open, and the group's rows as drawn. */
export interface GrantWalk {
  readonly highlighted: string | null
  readonly onHighlight: (key: string | null) => void
  readonly onRowOrderChange: (keys: readonly string[]) => void
}

/** The opened-row caret before the family (mock `.cf-caret`): ▸ shut, ▾ open. */
const CARET = 'text-muted-foreground w-3 flex-none text-[10px]'

function GrantLinesBody({
  needs,
  year,
  view,
  canWork,
  query,
  walk,
  onDone,
  onRefused,
}: {
  needs: readonly ApiAidNeedsCamper[]
  year: number
  view: AidView
  canWork: boolean
  query: string
  walk: GrantWalk | undefined
  onDone: (words: string) => void
  onRefused: ((words: string) => void) | undefined
}) {
  const sessions = useAidSessionRecords(year)
  const [folded, setFolded] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  // The keys ticked at the click while the dialog is open; the plan is derived from the read below.
  const [atClick, setAtClick] = useState<ReadonlySet<string> | null>(null)
  // What the search leaves, by the page's own matcher: right where no work is allowed and while folded too.
  const shown = useMemo(() => grantLinesMatching(needs, sessions, query), [needs, sessions, query])
  const matching = useMemo(() => new Set(shown.map(needsKey)), [shown])
  const searchExtra = useCallback((n: ApiAidNeedsCamper) => grantSearch(n, sessions), [sessions])
  const keys = useMemo(() => new Set(needs.map(needsKey)), [needs])
  const ticked = useMemo(() => [...selected].filter((k) => keys.has(k)), [selected, keys])
  const hidden = useMemo(() => hiddenTicks(ticked, matching, keys), [ticked, matching, keys])
  const singles = useMemo(() => needs.filter(singleSuggestion).map(needsKey), [needs])
  // From the CURRENT read on every render: a Confirm after a refetch never re-places a line someone
  // else placed meanwhile (a placement overwrites rather than refusing).
  const plan = useMemo(
    () => (atClick === null ? null : grantPlan(needs, atClick, hidden)),
    [atClick, needs, hidden]
  )

  const columns = useMemo(
    (): ReadonlyArray<DataColumn<ApiAidNeedsCamper>> => [
      {
        key: 'family',
        header: 'Family',
        width: 196,
        pinned: true,
        value: (n) => familyLabel(n.grant, n.grant.family_name).text,
        title: (n) =>
          `${labelWords(familyLabel(n.grant, n.grant.family_name))} · open the household page`,
        render: (n, ctx) => (
          <span className="flex min-w-0 items-center gap-1.5">
            <span className={CARET}>{ctx.highlighted ? '▾' : '▸'}</span>
            <Link
              className={`${KIT_LINK_CELL} min-w-0 truncate`}
              to={aidHref(`/aid/households/${String(n.grant.household_cm_id)}`, view)}
              onClick={(event) => event.stopPropagation()}
            >
              <HouseholdLabelText label={familyLabel(n.grant, n.grant.family_name)} />
            </Link>
          </span>
        ),
      },
      {
        key: 'line',
        header: 'The line in CampMinder',
        width: 380,
        value: grantLineWords,
        title: (n) => grantLineWords(n),
        render: grantLineCell,
      },
      {
        key: 'suggested',
        header: "The dashboard's suggestion",
        flex: true,
        value: (n) => suggestionCell(n, sessions),
        title: (n) => {
          const facts = evidenceLines(n).join(' · ')
          return facts === ''
            ? suggestionCell(n, sessions)
            : `${suggestionCell(n, sessions)} · ${facts}`
        },
        render: (n) =>
          n.suggestion === null ? (
            <span className={KIT_SMALL}>{suggestionShort(n, sessions, view.year)}</span>
          ) : (
            <span className="font-bold">{suggestionShort(n, sessions, view.year)}</span>
          ),
      },
      {
        key: 'amount',
        header: 'Amount',
        width: 90,
        align: 'right',
        value: (n) => n.grant.amount,
        render: (n) => <Money exact value={n.grant.amount} />,
      },
    ],
    [view, sessions]
  )
  const renderDetail = useCallback(
    (need: ApiAidNeedsCamper) => (
      <NeedsCamperPanel
        key={needsKey(need)}
        need={need}
        year={year}
        view={view}
        sessions={sessions}
        canWork={canWork}
        onDone={onDone}
        onRefused={onRefused}
      />
    ),
    [year, view, sessions, canWork, onDone, onRefused]
  )
  const bulkDone = useCallback(
    (words: string, placed: readonly number[]) => {
      const gone = new Set(placed.map(String))
      setSelected((current) => new Set([...current].filter((k) => !gone.has(k))))
      setAtClick(null)
      onDone(words)
    },
    [onDone]
  )

  // The heading counts what the search leaves, as the camp-aid sections do (scan #3117 D).
  const total = shown.reduce((sum, n) => sum + Math.round(n.grant.amount * 100), 0) / 100
  // The group's own bulk button, on its heading row, right: the single, exact suggestions, or the
  // checked lines with Clear (mock `gright`).
  const right = !canWork ? undefined : ticked.length > 0 ? (
    <>
      <span
        className="text-muted-foreground text-[12.5px]"
        title={`${String(ticked.length)} checked${hidden.size > 0 ? `, ${String(hidden.size)} of them hidden by the search` : ''}`}
      >
        {`${String(ticked.length)} checked${hidden.size > 0 ? ` · ${String(hidden.size)} hidden` : ''}`}
      </span>
      <button type="button" className={KIT_BTN} onClick={() => setAtClick(new Set(ticked))}>
        {`Confirm the ${String(ticked.length)} Checked…`}
      </button>
      <button type="button" className={KIT_BTN2} onClick={() => setSelected(new Set())}>
        Clear
      </button>
    </>
  ) : singles.length > 0 ? (
    <button
      type="button"
      className={KIT_BTN2}
      onClick={() => {
        setSelected(new Set([...selected, ...singles]))
        setAtClick(new Set(singles))
      }}
    >
      {`Confirm the ${String(singles.length)} Single, Exact ${singles.length === 1 ? 'Suggestion' : 'Suggestions'}…`}
    </button>
  ) : undefined

  return (
    <section>
      <GroupHeading
        title="Outside grant posted to the family"
        meta={`${String(shown.length)} ${shown.length === 1 ? 'line' : 'lines'} · ${formatExactMoney(total)}`}
        folded={folded}
        onToggle={() => {
          // Folding the group closes the line open in it, as the camp-aid groups do.
          if (!folded && walk !== undefined && walk.highlighted !== null) walk.onHighlight(null)
          setFolded(!folded)
        }}
        right={right}
      />
      {!folded && <GroupDoes spec={GRANT_DOES} />}
      {canWork && (
        <BulkGrantDialog
          plan={plan}
          year={year}
          sessions={sessions}
          onClose={() => setAtClick(null)}
          onDone={bulkDone}
        />
      )}
      {!folded && (
        <DataTable
          rows={needs}
          columns={columns}
          rowKey={needsKey}
          searchExtra={searchExtra}
          csvFilename={`camperships-money-to-place-grants-${String(year)}.csv`}
          hideToolbar
          nowrapHeaders
          urlPrefix="needs_"
          query={query}
          renderDetail={renderDetail}
          highlighted={walk?.highlighted}
          onHighlight={walk?.onHighlight}
          onRowOrderChange={walk?.onRowOrderChange}
          selected={canWork ? selected : undefined}
          onSelectedChange={canWork ? setSelected : undefined}
          emptyText="No outside-grant line matches the search."
        />
      )}
    </section>
  )
}

/**
 * To place's fourth group (M5; spec §8.2; D16, D126, D160; S3-6; mock `grantTable`): the outside-grant
 * lines posted to the family, each with the dashboard's suggestion; the opened row offers Confirm and
 * Another Camper…, and a bulk confirm takes the single, exact suggestions. Reads the grants read itself
 * (the Register's own cache entry); `householdCmId` narrows it under `?household=`, and `query` is the
 * page's one search box. Hidden while it loads, when the read fails (the tab says so above its table), and
 * when no line needs a camper: the camp-aid groups stand on their own.
 */
export function GrantLinesGroup({
  view,
  householdCmId,
  canWork,
  query = '',
  walk,
  onDone,
  onRefused,
}: {
  view: AidView
  householdCmId: number | null
  canWork: boolean
  /** The page's search box: the grant lines answer it too. */
  query?: string
  /** The page's one opened row and its ↑/↓ (ToPlaceTable owns the keys); without it a click opens a row, with no keys. */
  walk?: GrantWalk | undefined
  onDone: (words: string) => void
  /** Where the page says a refusal once the opened row that got it is gone. */
  onRefused?: ((words: string) => void) | undefined
}) {
  const grants = useAidGrants()
  const needs = useMemo(
    () => grantLinesFor(grants.data?.needs_camper ?? [], householdCmId),
    [grants.data, householdCmId]
  )
  if (grants.data === undefined || needs.length === 0) return null
  return (
    <GrantLinesBody
      needs={needs}
      year={grants.data.year}
      view={view}
      canWork={canWork}
      query={query}
      walk={walk}
      onDone={onDone}
      onRefused={onRefused}
    />
  )
}
