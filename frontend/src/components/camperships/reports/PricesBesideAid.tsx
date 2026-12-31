import { useAidDefinitions } from '../../../hooks/camperships/useAidDefinitions'
import { useAidPricesReport } from '../../../hooks/camperships/useAidPricesReport'
import { useAidSeasonClosed } from '../../../hooks/camperships/useAidSeasonClosed'
import { DisclosureSection } from '../../../kit/Disclosure'
import { QueryGuard } from '../../../kit/QueryGuard'
import { ReportTable } from '../../../kit/ReportTable'
import { AidDefinitionNotes } from '../shell/AidDefinitionNotes'
import type { AidView } from '../view/asOf'
import {
  PRICES_DESCRIPTION,
  PRICES_READING,
  PRICES_RETREAT,
  pricesColumns,
  pricesCsvName,
  pricesHeading,
  pricesRows,
  unpricedWords,
} from './pricesModel'

const SURFACE = 'reports-prices'

/**
 * Year over year's last table (kindred#3668): prices beside aid, 2022 to this season. A read of its own, so the
 * committee's four tables never wait on it. Season totals only: no count here opens a list. `notesBefore`: how many
 * notes the page has of its own; the table's marks number on from them.
 */
export function PricesBesideAid({
  view,
  link,
  notesBefore,
}: {
  view: AidView
  link: string
  notesBefore: number
}) {
  const prices = useAidPricesReport()
  const closed = useAidSeasonClosed()
  const { numberOf } = useAidDefinitions(SURFACE)
  const noteOf = (key: string) => {
    const n = numberOf(key)
    return n === null ? null : n + notesBefore
  }
  return (
    <QueryGuard
      isLoading={prices.isLoading}
      error={prices.error}
      data={prices.data}
      label="prices beside aid"
      onRetry={() => void prices.refetch()}
    >
      {(report) => {
        const unpriced = unpricedWords(report)
        return (
          <ReportTable
            heading={{ ...pricesHeading(report), closed }}
            description={PRICES_DESCRIPTION}
            columns={pricesColumns(noteOf)}
            rows={pricesRows(report)}
            csvFilename={pricesCsvName(view)}
            link={link}
            emptyText="Prices beside aid start with 2022."
            footnote={
              <>
                {unpriced !== null ? <p>{unpriced}</p> : null}
                <p>{PRICES_RETREAT}</p>
                <p>{PRICES_READING}</p>
              </>
            }
          />
        )
      }}
    </QueryGuard>
  )
}

/** The table's notes, folded under the page's own: a page shows six at most (`NOTES_CAP`). */
export function PricesNotes({ notesBefore }: { notesBefore: number }) {
  const { notes } = useAidDefinitions(SURFACE)
  if (notes.length === 0) return null
  const range = `${String(notesBefore + 1)} to ${String(notesBefore + notes.length)}`
  return (
    <DisclosureSection title={`Notes on prices beside aid (${range})`}>
      <AidDefinitionNotes surface={SURFACE} after={notesBefore} />
    </DisclosureSection>
  )
}
