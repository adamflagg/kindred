import { setAidSourcePayer } from '../../services/camperships/aidApi'
import type { ApiAidPayerIn } from '../../types/api-types'
import { useAidWrite } from './useAidWrite'

/**
 * Money › Funders' who-pays write (who-pays spec §5, §9). Who pays is read, never copied, so a decision moves the
 * season (Remaining, Rounds & budget, the grid), the Ledger, the register, Today and the reports on their next load:
 * `invalidateAidMoneyQueries` refreshes them all on settle, and `registry` adds the sources, the funds and the
 * grantor directory, and `jumpIndex` the jump box's index (a payer decides who has aid activity).
 */

export interface SetPayerVars {
  readonly sourceId: string
  readonly body: ApiAidPayerIn
}

/** Say who pays a CampMinder line: a live fund, Not aid, or undecided. */
export function useAidSetPayer() {
  return useAidWrite(
    (fetchWithAuth, vars: SetPayerVars) =>
      setAidSourcePayer(fetchWithAuth, vars.sourceId, vars.body),
    { registry: true, jumpIndex: true }
  )
}
