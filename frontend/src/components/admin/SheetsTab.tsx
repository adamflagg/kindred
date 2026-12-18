import { Chip } from '../../kit/Chip'
import type { ChipTone } from '../../kit/chipLooks'
import { Spinner } from '../../kit/States'
import {
  ExternalLink,
  FileSpreadsheet,
  AlertCircle,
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
import { TABLE_LOOK } from '../../kit/tableLooks'

const LOOK = TABLE_LOOK.sheets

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
      tone: 'emerald-100.emerald-700.d-emerald-900_30.emerald-300',
    },
    syncing: {
      icon: Clock,
      label: 'Syncing',
      tone: 'amber-100.amber-700.d-amber-900_30.amber-300',
      iconClass: 'animate-pulse',
    },
    error: {
      icon: AlertTriangle,
      label: 'Error',
      tone: 'red-100.red-700.d-red-900_30.red-300',
    },
  }
  const badge = config[status]
  const Icon = badge.icon
  return (
    <Chip
      shape="full-2x0.5-xs-m+f+gap-1"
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
    return date.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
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
  const { data: workbooks, isLoading, error } = useSheetsWorkbooks()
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

  if (error) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-950/30">
        <div className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 flex-shrink-0 text-red-600 dark:text-red-400" />
          <p className="text-sm text-red-600 dark:text-red-400">
            Failed to load workbooks: {error instanceof Error ? error.message : 'Unknown error'}
          </p>
        </div>
      </div>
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
              className="text-primary hover:text-primary/80 text-xs font-medium"
            >
              Export {currentYear}
            </button>
          )}
          <button
            onClick={handleFullExport}
            disabled={multiExport.isPending}
            className="bg-primary hover:bg-primary/90 text-primary-foreground flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50"
          >
            <Spinner icon="refresh" size="3.5" spinning={multiExport.isPending} />
            <span>{multiExport.isPending ? 'Exporting...' : 'Full Export'}</span>
          </button>
        </div>
      </div>

      {/* Loading State */}
      {isLoading && (
        <div className="flex items-center justify-center py-12">
          <Spinner icon="refresh" size="6" tone="primary" />
        </div>
      )}

      {/* No Workbooks State */}
      {!isLoading && workbooks?.length === 0 && (
        <div className="bg-card border-border rounded-lg border p-6 text-center">
          <FileSpreadsheet className="text-muted-foreground mx-auto mb-2 h-8 w-8" />
          <p className="text-muted-foreground mb-3 text-sm">No workbooks yet</p>
          <button
            onClick={handleFullExport}
            disabled={multiExport.isPending}
            className="bg-primary hover:bg-primary/90 text-primary-foreground rounded-md px-3 py-1.5 text-xs font-medium"
          >
            {multiExport.isPending ? 'Creating...' : 'Create Workbooks'}
          </button>
        </div>
      )}

      {/* Workbooks Table (Desktop) */}
      {!isLoading && sortedWorkbooks.length > 0 && (
        <>
          {/* Desktop table view */}
          <div className={`${LOOK.wrap} hidden sm:block`}>
            <table className={LOOK.table}>
              <thead className={LOOK.thead}>
                <tr className={LOOK.headRow}>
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
                      className={`${LOOK.row} ${
                        isGlobals
                          ? 'border-l-2 border-l-amber-500 bg-amber-50/30 dark:bg-amber-950/10'
                          : ''
                      }`}
                      onClick={() => window.open(workbook.url, '_blank', 'noopener,noreferrer')}
                    >
                      <td className={LOOK.td}>
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{name}</span>
                          <ExternalLink className="text-muted-foreground h-3 w-3" />
                        </div>
                      </td>
                      <td className={LOOK.tdNum}>{workbook.tab_count}</td>
                      <td className={LOOK.tdNum}>{workbook.total_records.toLocaleString()}</td>
                      <td className={LOOK.tdMuted}>{formatDate(workbook.last_sync)}</td>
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
        <span className="font-medium">Full Export</span> updates all workbooks. Click any row to
        open in Google Sheets.
      </p>
    </div>
  )
}
