import { formatDateLook } from '../../kit/dateFormats'
import { Chip } from '../../kit/Chip'
import type { ChipTone } from '../../kit/chipLooks'
import { FailedLine } from '../../kit/QueryGuard'
import { EmptyPanel, ErrorPanel, LoadingBlock, Spinner } from '../../kit/States'
import {
  ExternalLink,
  RefreshCw,
  FileSpreadsheet,
  CheckCircle,
  Clock,
  AlertTriangle,
} from 'lucide-react'
import {
  useSheetsWorkbooks,
  useMultiWorkbookExport,
  type SheetsWorkbook,
} from '../../hooks/useSheetsWorkbooks'
import { useYear } from '../../hooks/useCurrentYear'
import { TABLE_LOOK, airy } from '../../kit/tableLooks'
import { KIT_BTN, KIT_LINK_SM } from '../../kit/tokens'

const LOOK = airy(TABLE_LOOK.figures)
/** The Globals workbook's row: every season's tabs, so it is told from the years by its amber. */
const GLOBALS_ROW =
  '[&>*]:bg-amber-50 dark:[&>*]:bg-amber-950/20 [&>:first-child]:shadow-[inset_2px_0_0_var(--color-amber-500)]'

/**
 * SheetsTab - Google Sheets Workbooks Management Tab
 *
 * Displays all Google Sheets workbooks in a unified table with links, status, and export controls.
 * Uses the multi-workbook architecture where:
 * - Globals workbook contains non-year-specific data + master index
 * - Per-year workbooks contain year-specific data
 */

function StatusBadge({
  status,
  errorMessage,
}: {
  status: SheetsWorkbook['status']
  errorMessage?: string
}) {
  const config: Record<
    SheetsWorkbook['status'],
    { icon: typeof CheckCircle; label: string; tone: ChipTone; iconClass?: string }
  > = {
    ok: {
      icon: CheckCircle,
      label: 'OK',
      tone: 'ok',
    },
    syncing: {
      icon: Clock,
      label: 'Syncing',
      tone: 'amber',
      iconClass: 'animate-pulse',
    },
    error: {
      icon: AlertTriangle,
      label: 'Error',
      tone: 'red',
    },
  }
  const badge = config[status]
  const Icon = badge.icon
  return (
    <Chip
      shape="pill"
      tone={badge.tone}
      title={status === 'error' && errorMessage ? errorMessage : undefined}
    >
      <Icon className={`h-3 w-3 ${badge.iconClass ?? ''}`} />
      <span>{badge.label}</span>
    </Chip>
  )
}

function formatDate(dateStr: string) {
  if (!dateStr) return 'Never'
  try {
    const date = new Date(dateStr)
    return formatDateLook(date, 'usMonthDayTime')
  } catch {
    return dateStr
  }
}

/** Mobile card view for small screens */
function WorkbookMobileCard({ workbook }: { workbook: SheetsWorkbook }) {
  const isGlobals = workbook.workbook_type === 'globals'
  const name = isGlobals ? 'Globals' : String(workbook.year)

  return (
    <a
      href={workbook.url}
      target="_blank"
      rel="noopener noreferrer"
      className={`hover:border-primary/50 block rounded-lg border p-3 transition-colors ${
        isGlobals
          ? 'border-border border-l-2 border-l-amber-500 bg-amber-50/30 dark:bg-amber-950/10'
          : 'border-border bg-card'
      }`}
    >
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{name}</span>
          <ExternalLink className="text-muted-foreground h-3 w-3" />
        </div>
        <StatusBadge status={workbook.status} errorMessage={workbook.error_message} />
      </div>
      <div className="text-muted-foreground flex items-center gap-4 text-xs">
        <span>{workbook.tab_count} tabs</span>
        <span className="tabular-nums">{workbook.total_records.toLocaleString()} records</span>
        <span className="ml-auto">{formatDate(workbook.last_sync)}</span>
      </div>
    </a>
  )
}

export function SheetsTab() {
  const currentYear = useYear()
  const { data: workbooks, isLoading, error, refetch } = useSheetsWorkbooks()
  const multiExport = useMultiWorkbookExport()

  const handleFullExport = () => {
    multiExport.mutate({})
  }

  const handleYearExport = (year: number) => {
    multiExport.mutate({ years: [year], includeGlobals: false })
  }

  // Combine all workbooks: globals first, then years descending
  const sortedWorkbooks = (workbooks ?? []).toSorted((a, b) => {
    if (a.workbook_type === 'globals') return -1
    if (b.workbook_type === 'globals') return 1
    return b.year - a.year
  })

  const errorText = error instanceof Error ? error.message : 'Unknown error'

  // Only a first load that failed has nothing to show. The list refreshes every 30 seconds, and a
  // failed refresh keeps the workbooks already loaded (below).
  if (error && !workbooks) {
    return (
      <ErrorPanel
        title={<>Failed to load workbooks: {errorText}</>}
        action={
          <button type="button" className={KIT_BTN} onClick={() => void refetch()}>
            Try again
          </button>
        }
      />
    )
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header with Export Buttons */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-foreground text-base font-semibold">Google Sheets</h2>
          <p className="text-muted-foreground text-xs">Export data to workbooks</p>
        </div>
        <div className="flex items-center gap-2">
          {currentYear && sortedWorkbooks.some((w) => w.year === currentYear) && (
            <button
              onClick={() => handleYearExport(currentYear)}
              disabled={multiExport.isPending}
              className={KIT_LINK_SM}
            >
              Export {currentYear}
            </button>
          )}
          <button onClick={handleFullExport} disabled={multiExport.isPending} className={KIT_BTN}>
            {multiExport.isPending ? <Spinner size="3.5" /> : <RefreshCw className="h-3.5 w-3.5" />}
            <span>{multiExport.isPending ? 'Exporting...' : 'Full Export'}</span>
          </button>
        </div>
      </div>

      {error && <FailedLine onRetry={() => void refetch()} />}

      {/* Loading State */}
      {isLoading && <LoadingBlock />}

      {/* No Workbooks State */}
      {!isLoading && workbooks?.length === 0 && (
        <EmptyPanel
          icon={FileSpreadsheet}
          title="No workbooks yet"
          action={
            <button onClick={handleFullExport} disabled={multiExport.isPending} className={KIT_BTN}>
              {multiExport.isPending ? 'Creating...' : 'Create Workbooks'}
            </button>
          }
        />
      )}

      {/* Workbooks Table (Desktop) */}
      {!isLoading && sortedWorkbooks.length > 0 && (
        <>
          {/* Desktop table view */}
          <div className={`${LOOK.frame} hidden sm:block`}>
            <table className={LOOK.table}>
              <thead>
                <tr>
                  <th className={LOOK.th}>Workbook</th>
                  <th className={LOOK.thNum}>Tabs</th>
                  <th className={LOOK.thNum}>Records</th>
                  <th className={LOOK.thNum}>Last Sync</th>
                  <th className={LOOK.thMid}>Status</th>
                </tr>
              </thead>
              <tbody>
                {sortedWorkbooks.map((workbook) => {
                  const isGlobals = workbook.workbook_type === 'globals'
                  const name = isGlobals ? 'Globals' : String(workbook.year)

                  return (
                    <tr
                      key={workbook.id}
                      className={`${LOOK.rowOpens} ${LOOK.rowMid} ${isGlobals ? GLOBALS_ROW : ''}`}
                      onClick={() => window.open(workbook.url, '_blank', 'noopener,noreferrer')}
                    >
                      <td className={LOOK.td}>
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{name}</span>
                          <ExternalLink className="text-muted-foreground h-3 w-3" />
                        </div>
                      </td>
                      <td className={`${LOOK.tdMuted} text-right`}>{workbook.tab_count}</td>
                      <td className={`${LOOK.tdMuted} text-right`}>
                        {workbook.total_records.toLocaleString()}
                      </td>
                      <td className={`${LOOK.tdMuted} text-right`}>
                        {formatDate(workbook.last_sync)}
                      </td>
                      <td className={LOOK.tdMid}>
                        <StatusBadge
                          status={workbook.status}
                          errorMessage={workbook.error_message}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile card view */}
          <div className="space-y-2 sm:hidden">
            {sortedWorkbooks.map((workbook) => (
              <WorkbookMobileCard key={workbook.id} workbook={workbook} />
            ))}
          </div>
        </>
      )}

      {/* Help Text */}
      <p className="text-muted-foreground text-xs">
        <span className="font-medium">Full Export</span> updates Globals and the current
        season&apos;s workbook. Click any row to open in Google Sheets.
      </p>
    </div>
  )
}
