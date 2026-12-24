import { useAidPricesReport } from '../../../hooks/camperships/useAidPricesReport'
import { QueryGuard } from '../../../kit/QueryGuard'
import { ReportTable } from '../../../kit/ReportTable'
import type { AidView } from '../view/asOf'
import {
  PRICES_DESCRIPTION,
  pricesColumns,
  pricesCsvName,
  pricesHeading,
  pricesRows,
  unpricedWords,
} from './pricesModel'
import type { NoteOf } from './statisticsModel'

/**
 * Year over year's last table (kindred#3668): prices beside aid, 2022 to this season. A read of its own, so the
 * committee's four tables never wait on it. Season totals only: no count here opens a list.
 */
export function PricesBesideAid({
  view,
  link,
  noteOf,
}: {
  view: AidView
  link: string
  noteOf: NoteOf
}) {
  const prices = useAidPricesReport()
  return (
    <QueryGuard
      isLoading={prices.isLoading}
      error={prices.data ? null : prices.error}
      data={prices.data}
      label="prices beside aid"
    >
      {(report) => (
        <ReportTable
          heading={pricesHeading(report)}
          description={PRICES_DESCRIPTION}
          columns={pricesColumns(noteOf)}
          rows={pricesRows(report)}
          csvFilename={pricesCsvName(view)}
          link={link}
          emptyText="Prices beside aid start with 2022."
          footnote={unpricedWords(report) ?? undefined}
        />
      )}
    </QueryGuard>
  )
}
