/**
 * The who-pays fields of a fixture source row, shared by `registryFixtures.ts` and `sourcesFixtures.ts`.
 * Who pays is derived as PR 1's backfill rule reads the old classification (who-pays spec §6), and a row may
 * say it outright (`payer` / `side`). `who_paid` then follows the side as the server derives it
 * (`financial_aid_ledger_service.who_paid`). `needs_group` stands the line's own families in for its fund's: the
 * server asks whether the fund has a group this season, and these fixtures have one row per grantor, so the line's
 * families are its fund's. An outside line with none needs a group; an undecided line never does.
 */
import type { ApiAidSourceRow } from '../../../types/api-types'

function backfill(row: ApiAidSourceRow): Pick<ApiAidSourceRow, 'payer' | 'side'> {
  if (row.funder_type === 'unknown') return { payer: '', side: 'undecided' }
  if (!row.counts_as_aid) return { payer: 'not_aid', side: 'not_aid' }
  if (row.funder_type === 'camp') return { payer: 'own_aid', side: 'camp' }
  return row.grantor_key === ''
    ? { payer: '', side: 'undecided' }
    : { payer: row.grantor_key, side: 'outside' }
}

function named(over: Partial<ApiAidSourceRow>): Partial<ApiAidSourceRow> {
  return {
    ...(over.payer === undefined ? {} : { payer: over.payer }),
    ...(over.side === undefined ? {} : { side: over.side }),
  }
}

/** The row with `payer`, `side`, `needs_group` and `who_paid` settled from what it says. */
export function withWhoPays(row: ApiAidSourceRow, over: Partial<ApiAidSourceRow>): ApiAidSourceRow {
  const decided = { ...row, ...backfill(row), ...named(over) }
  return {
    ...decided,
    needs_group: decided.side === 'outside' && decided.implied_program_families.length === 0,
    who_paid:
      decided.side === 'camp' ? 'the camp' : decided.side === 'outside' ? 'another funder' : null,
  }
}
