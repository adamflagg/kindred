import {
  archiveAidFund,
  createAidFund,
  restoreAidFund,
  saveAidFund,
  saveAidFundTerms,
} from '../../services/camperships/aidApi'
import type {
  ApiAidFundIn,
  ApiAidFundSave,
  ApiAidFundStateIn,
  ApiAidFundTermsIn,
} from '../../types/api-types'
import { useAidWrite } from './useAidWrite'

/**
 * Money › Funders' fund writes (who-pays spec §5, §9). A fund's side, group, label and pays-last decide what each
 * of its lines does, so every write refreshes what `useAidSetPayer` does: the season, the Ledger, the register,
 * Today and the reports (`invalidateAidMoneyQueries`), plus the sources, the funds and the grantor directory
 * (`registry`). Camp-side funds are `rules` only; the server refuses the rest (403).
 */

export interface CreateFundVars {
  readonly body: ApiAidFundIn
}

/** A new fund: its side, and its first terms, read by every season. */
export function useAidCreateFund() {
  return useAidWrite(
    (fetchWithAuth, vars: CreateFundVars) => createAidFund(fetchWithAuth, vars.body),
    { registry: true }
  )
}

export interface SaveFundVars {
  readonly key: string
  readonly body: ApiAidFundSave
}

/** A fund's name and notes, for every season. */
export function useAidSaveFund() {
  return useAidWrite(
    (fetchWithAuth, vars: SaveFundVars) => saveAidFund(fetchWithAuth, vars.key, vars.body),
    { registry: true }
  )
}

export interface SaveFundTermsVars {
  readonly key: string
  readonly year: number
  /** Only the changed fields (`termsPatch`): an omitted one keeps its stored value. */
  readonly body: ApiAidFundTermsIn
}

/** What a fund is in the season shown: its group, label, pays-last (and its side, finance only). */
export function useAidSaveFundTerms() {
  return useAidWrite(
    (fetchWithAuth, vars: SaveFundTermsVars) =>
      saveAidFundTerms(fetchWithAuth, vars.key, vars.year, vars.body),
    { registry: true }
  )
}

export interface FundStateVars {
  readonly key: string
  readonly body: ApiAidFundStateIn
}

/** Archive a fund: hidden from the pickers, kept for history. */
export function useAidArchiveFund() {
  return useAidWrite(
    (fetchWithAuth, vars: FundStateVars) => archiveAidFund(fetchWithAuth, vars.key, vars.body),
    { registry: true }
  )
}

/** Bring an archived fund back. */
export function useAidRestoreFund() {
  return useAidWrite(
    (fetchWithAuth, vars: FundStateVars) => restoreAidFund(fetchWithAuth, vars.key, vars.body),
    { registry: true }
  )
}
