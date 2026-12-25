import { useState } from 'react'

import { BandTable, type BandCell, type BandColumn, type BandRow } from '../../../kit/BandTable'
import { Meter, SwatchLegend } from '../../../kit/Cards'
import { CsvButton } from '../../../kit/CsvButton'
import { withLinkLine } from '../../../kit/csv'
import { HH_NOTE } from '../../../kit/kitStyles'
import { toCents } from '../../../kit/money'
import { Money } from '../../../kit/MoneyText'
import { StatusPill } from '../../../kit/Pills'
import { QueryGuard } from '../../../kit/QueryGuard'
import { KIT_LINK } from '../../../kit/tokens'
import { useAidPastSeasons } from '../../../hooks/camperships/useAidPastSeasons'
import type {
  ApiAidHouseholdPage,
  ApiAidPastFigures,
  ApiAidPastSeasons,
} from '../../../types/api-types'
import { buildCsvContent, downloadCsv } from '../../../utils/csvExport'
import { householdCsvName } from './householdModel'
import {
  ACROSS,
  earlierYears,
  nothingToCompare,
  pastSeasonsCsv,
  pastSections,
  undecidedWords,
  type PastEntry,
  type PastName,
} from './pastSeasonsModel'

type Names = Readonly<Record<string, string>>

const COLUMNS: readonly BandColumn[] = [
  { key: 'season', head: 'Season', width: 104 },
  { key: 'who', head: 'Camper and session', width: 244 },
  { key: 'price', head: 'Price', width: 68, num: true, rule: true },
  {
    key: 'asked',
    head: 'Asked',
    title: "What the family asked for on the season's aid form",
    width: 66,
    num: true,
  },
  { key: 'r1', head: 'Round 1', width: 66, num: true, rule: true, group: 'Camp aid' },
  { key: 'r2', head: 'Round 2', width: 64, num: true },
  { key: 'r3', head: 'Round 3', width: 64, num: true },
  { key: 'camp', head: 'Total', width: 68, num: true },
  { key: 'outside', head: 'Outside grants', width: 96, num: true, rule: true },
  { key: 'family', head: "Family's share", width: 96, num: true },
  {
    key: 'bar',
    head: '',
    width: 92,
    rule: true,
    group: 'Share of the session price',
    groupTitle:
      "The camp's aid, outside grants and the family's share, each as a part of the session price. They add to 100%.",
  },
  {
    key: 'campPct',
    head: <SwatchLegend items={[{ swatch: 'r1', label: 'Camp' }]} />,
    width: 58,
    num: true,
  },
  {
    key: 'grantsPct',
    head: <SwatchLegend items={[{ swatch: 'grants', label: 'Grants' }]} />,
    width: 62,
    num: true,
  },
  {
    key: 'familyPct',
    head: <SwatchLegend items={[{ swatch: 'rest', label: 'Family' }]} />,
    width: 62,
    num: true,
  },
]
/** From Round 1 to the last share: the columns one sentence stands in for when a season's aid is told elsewhere. */
const AID_COLUMNS = 10
const MIN_WIDTH = 1150

function NameWords({ name, strong }: { name: PastName; strong: boolean }) {
  return (
    <span title={name.title}>
      {strong ? <b className="font-semibold">{name.who}</b> : name.who}
      {name.where !== '' && <span className="text-muted-foreground"> · {name.where}</span>}
    </span>
  )
}

/** Round 1 to Total. Nothing posted yet, no aid and rounds nobody recorded are three different things. */
function campCells(f: ApiAidPastFigures, strong: boolean): BandCell[] {
  if (f.camp === null)
    return [
      {
        content: f.rounds === null ? 'not recorded by camper' : 'nothing posted yet',
        span: 4,
        words: true,
      },
    ]
  const rounds: BandCell[] =
    f.rounds === null
      ? [
          {
            content: toCents(f.camp) === 0 ? 'no aid' : 'rounds not recorded',
            span: 3,
            words: true,
          },
        ]
      : [0, 1, 2].map((i) => ({ content: <Money value={f.rounds?.[i]} />, strong }))
  return [...rounds, { content: <Money value={f.camp} />, strong }]
}

function figureCells(
  f: ApiAidPastFigures,
  strong: boolean,
  under: 'words' | 'blank' | null
): BandCell[] {
  const lead: BandCell[] = [
    { content: <Money value={f.price} />, strong },
    f.asked === null
      ? { content: 'none', muted: true }
      : { content: <Money value={f.asked} />, strong },
  ]
  if (under !== null)
    return [
      ...lead,
      {
        content: under === 'words' ? `aid shown under ${ACROSS}, below` : '',
        span: AID_COLUMNS,
        words: true,
      },
    ]
  const { shares } = f
  const pct = (n: number | undefined): BandCell =>
    n === undefined ? { content: '—', muted: true } : { content: `${String(n)}%`, strong }
  return [
    ...lead,
    ...campCells(f, strong),
    { content: <Money value={f.outside} />, strong },
    { content: <Money value={f.family_share} />, strong },
    {
      content: shares !== null && (
        <Meter
          segments={[
            { tone: 'r1', left: 0, width: shares.camp },
            { tone: 'grants', left: shares.camp, width: shares.outside },
          ]}
        />
      ),
    },
    pct(shares?.camp),
    pct(shares?.outside),
    pct(shares?.family),
  ]
}

function rowsOf(entry: PastEntry): BandRow[] {
  const id = String(entry.year)
  const season: BandCell = {
    muted: entry.away,
    content: (
      <span className="whitespace-nowrap">
        <b>{entry.year}</b>
        {entry.soFar && (
          <StatusPill tone="line" className="ml-1.5">
            so far
          </StatusPill>
        )}
      </span>
    ),
  }
  if (entry.figures === null)
    return [
      {
        key: id,
        cells: [season, { content: entry.name.who, span: COLUMNS.length - 1, muted: true }],
      },
    ]
  const rows: BandRow[] = [
    {
      key: id,
      cells: [
        season,
        { content: <NameWords name={entry.name} strong={entry.total} /> },
        ...figureCells(entry.figures, entry.total, entry.under ? 'words' : null),
      ],
    },
    ...entry.lines.map((line) => ({
      key: `${id}-${line.key}`,
      cells: [
        { content: '' },
        { content: <NameWords name={line.name} strong={false} />, indent: true },
        ...figureCells(line.figures, false, entry.under ? 'blank' : null),
      ],
    })),
  ]
  if (entry.notes.length > 0)
    rows.push({
      key: `${id}-notes`,
      cells: [
        { content: '' },
        { content: entry.notes.join(' '), span: COLUMNS.length - 1, note: true },
      ],
    })
  return rows.map((row, i) => ({ ...row, joined: i < rows.length - 1 }))
}

/** "2023", "2023 and 2022", "2024 to 2022". */
function yearsWords(years: readonly number[]): string {
  const [first, ...rest] = years
  const last = rest.at(-1)
  if (last === undefined) return String(first)
  return `${String(first)} ${rest.length === 1 ? 'and' : 'to'} ${String(last)}`
}

function Seasons({ read, names }: { read: ApiAidPastSeasons; names: Names }) {
  const [all, setAll] = useState(false)
  const none = nothingToCompare(read)
  const undecided = undecidedWords(read)
  const earlier = earlierYears(read)
  if (none !== null)
    return <p className={HH_NOTE}>{[none, undecided].filter((w) => w !== null).join(' ')}</p>
  return (
    <>
      <BandTable
        label="Past seasons"
        columns={COLUMNS}
        minWidth={MIN_WIDTH}
        sections={pastSections(read, names, all).map(({ key, band, entries }) => ({
          key,
          band,
          rows: entries.flatMap(rowsOf),
        }))}
      />
      <div className="mt-1.5 flex items-baseline gap-4">
        {earlier.length > 0 && (
          <button type="button" className={`${KIT_LINK} flex-none`} onClick={() => setAll(!all)}>
            {all ? 'Show Only the Last Three ▴' : `Show ${yearsWords(earlier)} ▾`}
          </button>
        )}
        <p className={HH_NOTE}>
          Family&apos;s share is the price less camp aid and grants, not payments received. Asked is
          the aid form&apos;s figure. Before 2026, camp aid is what CampMinder posted; that
          year&apos;s sheet only says how it splits between campers.
          {undecided !== null && ` ${undecided}`}
        </p>
      </div>
    </>
  )
}

/**
 * The Past seasons tab (#3526; owner 2026-12-23, layout A): the family's aid season by season, a green band per
 * program, this season first. What to compare is the shares of the session price, with the dollars beside them.
 */
export function PastSeasonsPanel({
  householdCmId,
  programNames,
}: {
  householdCmId: number
  programNames: Names
}) {
  const query = useAidPastSeasons(householdCmId)
  return (
    <QueryGuard
      isLoading={query.isLoading}
      error={query.data ? null : query.error}
      data={query.data}
      label="past seasons"
      frame={false}
      onRetry={() => void query.refetch()}
    >
      {(read) => <Seasons read={read} names={programNames} />}
    </QueryGuard>
  )
}

/** The tab bar's download, there once the tab has seasons to compare. It shares the panel's read. */
export function PastSeasonsDownload({
  page,
  programNames,
}: {
  page: ApiAidHouseholdPage
  programNames: Names
}) {
  const { data } = useAidPastSeasons(page.household_cm_id)
  if (data === undefined || nothingToCompare(data) !== null) return null
  const table = pastSeasonsCsv(data, programNames)
  return (
    <CsvButton
      onWhite
      label="Download Past Seasons"
      onDownload={() =>
        downloadCsv(
          buildCsvContent(table.headers, withLinkLine(table.rows, window.location.href)),
          householdCsvName(page, 'past-seasons')
        )
      }
    />
  )
}
