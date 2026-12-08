/**
 * The who-pays fields of a fixture source row, shared by `registryFixtures.ts` and `sourcesFixtures.ts`.
 * Each row says who pays it outright (`payer` / `side`); the old classification fields are gone from the row
 * (who-pays PR 3). `who_paid` then follows the side as the server derives it
 * (`financial_aid_ledger_service.who_paid`). `needs_group` stands the line's own families in for its fund's: the
 * server asks whether the fund has a group this season, and these fixtures have one row per grantor, so the line's
 * families are its fund's. An outside line with none needs a group; an undecided line never does.
 */
import type { ApiAidSourceRow } from '../../../types/api-types'

/** The row with `payer`, `side`, `needs_group` and `who_paid` settled from what it says. */
export function withWhoPays(row: ApiAidSourceRow): ApiAidSourceRow {
  return {
    ...row,
    needs_group: row.side === 'outside' && row.implied_program_families.length === 0,
    who_paid: row.side === 'camp' ? 'the camp' : row.side === 'outside' ? 'another funder' : null,
  }
}
