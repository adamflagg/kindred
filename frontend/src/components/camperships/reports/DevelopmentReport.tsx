import { Checkbox } from '../../../kit/Checkbox'
import { useMemo, useState } from 'react'

import { aidSection, visibleSections, visibleTabs } from '../../../config/aidNav'
import { useAidDefinitions } from '../../../hooks/camperships/useAidDefinitions'
import { useAidDevelopment } from '../../../hooks/camperships/useAidDevelopment'
import { usePermissions } from '../../../hooks/usePermissions'
import { QueryGuard } from '../../../kit/QueryGuard'
import { StateLine } from '../../../kit/States'
import { aidHref, type AidView } from '../view/asOf'
import { KIT_FLABEL } from '../../../kit/tokens'
import { CopyButton, CsvButton } from '../../../kit/CsvButton'
import { campToday, formatShortDate } from '../../../kit/dates'
import { DefinitionNotes } from '../../../kit/DefinitionNotes'
import { REPORT_NOTE, REPORT_TITLE } from '../../../kit/reportStyles'
import { ReportTable } from '../../../kit/ReportTable'
import { Toolbar } from '../../../kit/Toolbar'
import { useReportExport } from '../../../kit/useReportExport'
import { AsOfColumn } from './AsOfColumn'
import {
  AS_REPORTED_NOTE_KEY,
  cappedWords,
  datedSeasons,
  developmentColumns,
  developmentCsvName,
  developmentHeading,
  developmentTable,
  groupsFromWords,
  noFiguresWords,
  rebuildReason,
  SHOW_REBUILD_SWITCH,
  type AsOfPick,
} from './developmentModel'

const PATH = '/aid/reports/development'
const TITLE = 'Development report'

/**
 * Reports › Development › Report (spec §9.4; D65, D66, D87–D94, D96, D99, D158; the approved final mock
 * reports-development): ONE toolbar row (the title · Show As Of a Date… | status · Copy · Download CSV),
 * then development's lines by group with seasons as columns, As reported and The dashboard in two groups,
 * all money, never a family; muted lines under the table when the groups follow an earlier season's rules
 * (#53) or requests were capped, then six notes.
 * The rebuild switch is hidden until the backfill exists (`SHOW_REBUILD_SWITCH`); the as-of column is on
 * demand and saved nowhere (D68). Live only.
 */
export function DevelopmentReport({ view }: { view: AidView }) {
  // The on-demand column lives in component state only: leave the page and it is gone (D68).
  const [asOf, setAsOf] = useState<AsOfPick | null>(null)
  const live = useAidDevelopment()
  const asked = useAidDevelopment(asOf)
  // While the dated read is out, or if it was refused, the live report stays and so does the control.
  const development = asOf !== null && asked.data ? asked : live
  const link = aidHref(PATH, view)
  // Each funder line opens its group on Money › Funders, for a user who can open that tab.
  const { hasPermission } = usePermissions()
  const fundersHref = useMemo(
    () =>
      visibleSections({ hasPermission }).some((section) => section.key === 'money') &&
      visibleTabs(aidSection('money'), { hasPermission }).some((tab) => tab.slug === 'funders')
        ? (params: Readonly<Record<string, string>>) => aidHref('/aid/money/funders', view, params)
        : undefined,
    [hasPermission, view]
  )
  // The registry's six notes, numbered in the registry's order (the final mock's six).
  const definitions = useAidDefinitions('reports-development')
  const data = development.data
  const table = useMemo(
    () => (data ? developmentTable(data, { fundersHref, registry: definitions.entries }) : null),
    [data, fundersHref, definitions.entries]
  )
  const seasons = useMemo(() => (data ? datedSeasons(data) : []), [data])
  const shown = asOf !== null && asked.data ? asOf : null
  const asReportedAt = definitions.entries.findIndex((entry) => entry.key === AS_REPORTED_NOTE_KEY)
  const columns = useMemo(
    () =>
      data
        ? developmentColumns(data, shown, {
            asReportedNote: asReportedAt < 0 ? null : asReportedAt + 1,
          })
        : [],
    [data, shown, asReportedAt]
  )
  const rows = table?.rows ?? []
  const emptyWords = data ? noFiguresWords(data) : null
  const exporter = useReportExport({
    heading: data ? developmentHeading(data, TITLE) : EMPTY_HEADING,
    columns,
    rows,
    csvFilename: developmentCsvName(view, 'report'),
    link,
  })
  // A refusal (today or later) is the status slot, in warn tone, the server's full words in its title.
  const refusal = asOf !== null && asked.isError ? asked.error.message : null
  // The mock's short advice fits only a day not yet past; any other refusal names the server's own words.
  const status =
    refusal !== null && asOf !== null
      ? `⚠ Can't show ${formatShortDate(asOf.day)}: ${asOf.day >= campToday() ? 'pick a day before today' : refusal}`
      : (exporter.failed ?? undefined)

  return (
    <div className="space-y-2">
      <Toolbar
        {...(status === undefined ? {} : { status })}
        {...(refusal === null ? {} : { statusTitle: refusal })}
        statusWarn={refusal !== null}
        left={
          <>
            <h2 className={`${REPORT_TITLE} shrink-0 whitespace-nowrap`}>{TITLE}</h2>
            <span className="bg-border h-5 w-px flex-none" />
            <AsOfColumn
              seasons={seasons}
              shown={shown}
              onShow={setAsOf}
              onRemove={() => setAsOf(null)}
              pending={asOf !== null && asked.isFetching}
            />
            {SHOW_REBUILD_SWITCH && data && rebuildReason(data) !== null && (
              <label className={`${KIT_FLABEL} inline-flex items-center gap-1.5`}>
                <Checkbox disabled checked={false} readOnly />
                Show the dashboard&apos;s rebuild for 2022–2025
              </label>
            )}
          </>
        }
        right={
          <>
            <CopyButton
              copied={exporter.copied}
              disabled={data === undefined || emptyWords !== null}
              onCopy={() => void exporter.copy()}
            />
            <CsvButton
              disabled={data === undefined || emptyWords !== null}
              onDownload={exporter.download}
            />
          </>
        }
      />
      <QueryGuard
        isLoading={development.isLoading}
        error={data ? null : development.error}
        data={data}
        label="the Development report"
      >
        {(read) => {
          const capped = cappedWords(read)
          const groupsFrom = groupsFromWords(read)
          const lines = [groupsFrom, capped].filter((line): line is string => line !== null)
          return (
            <ReportTable
              showHeading={false}
              fixed
              heading={developmentHeading(read, TITLE)}
              columns={columns}
              rows={rows}
              csvFilename={developmentCsvName(view, 'report')}
              link={link}
              {...(emptyWords === null ? {} : { emptyBody: emptyWords })}
              footnote={
                lines.length === 0
                  ? undefined
                  : lines.map((line) => (
                      <p key={line} className={REPORT_NOTE}>
                        {line}
                      </p>
                    ))
              }
            />
          )
        }}
      </QueryGuard>
      {definitions.error && definitions.entries.length === 0 ? (
        <StateLine tone="mutedXs" className="mt-3">
          The definitions for these figures couldn&apos;t load.
        </StateLine>
      ) : (
        <DefinitionNotes notes={table?.notes ?? []} />
      )}
    </div>
  )
}

const EMPTY_HEADING = {
  title: TITLE,
  season: 0,
  figuresOn: '1970-01-01',
  live: true,
  basis: null,
} as const
