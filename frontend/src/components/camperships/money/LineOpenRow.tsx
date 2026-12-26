import { useState } from 'react'

import { getCampNameShort } from '../../../config/branding'
import type { ApiAidFund, ApiAidFundTerms, ApiAidSourceRow } from '../../../types/api-types'
import {
  KIT_BODY,
  KIT_BTN,
  KIT_BTN2,
  KIT_PANEL_RULE,
  KIT_PHEAD,
  KIT_POPEN_META,
} from '../../../kit/tokens'
import { formatExactMoney } from '../../../kit/money'
import { canChangeWhoPays } from './fundersModel'
import { lastChangeWords } from './sourcesModel'
import { WhoPaysEditor } from './WhoPaysEditor'

/**
 * An opened Funders row's indent: with the detail line's own 12px, its panels start 34px in, under the line's words
 * past the caret (mock `td.cf-detail` padding-left 34px).
 */
export const OPEN_INDENT = 'pl-[22px]'
/** Two panels side by side, in the To place opened row's grammar (ToPlaceOpenRow, R-A). */
export const TWO_PANELS = `grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] items-stretch text-sm ${OPEN_INDENT}`
export const LEFT_PANEL = `flex min-w-0 flex-col gap-1 border-r pr-4 ${KIT_PANEL_RULE}`
export const RIGHT_PANEL = 'flex min-w-0 flex-col gap-2 pl-4'

const plural = (n: number, one: string, many = `${one}s`) => `${String(n)} ${n === 1 ? one : many}`

/**
 * One CampMinder line, opened (mock `whoPaysPanel`): left, the line (who pays is its parent row, so it isn't repeated:
 * owner 2026-12-08); right, "Say who pays…" /
 * "Change who pays…", which opens the Who pays editor in its place. Finance (`canPickCampSide`) decides any line;
 * development (`canDecide` without it) decides a line the camp doesn't pay, and reads the rest.
 */
export function LineOpenRow({
  source,
  funds,
  terms,
  year,
  canDecide,
  canPickCampSide,
  onDone,
}: {
  source: ApiAidSourceRow
  funds: readonly ApiAidFund[]
  terms: readonly ApiAidFundTerms[]
  year: number
  /** `rules` or `grantors`: may say who pays at all. */
  canDecide: boolean
  /** `rules`: may pick (or move off) the camp's own funds. */
  canPickCampSide: boolean
  onDone: (words: string, payer: string) => void
}) {
  const camp = getCampNameShort()
  const [editing, setEditing] = useState(false)
  const lines = source.lines ?? 0
  const change = lastChangeWords(source.last_change)
  const editable = canDecide && canChangeWhoPays(source, canPickCampSide)

  return (
    <div data-testid="line-panel" className={TWO_PANELS}>
      <div className={LEFT_PANEL}>
        <p className={KIT_PHEAD}>This line in CampMinder</p>
        <p className={KIT_BODY}>{source.description}</p>
        <p className={KIT_POPEN_META}>
          {lines > 0
            ? `${plural(lines, 'line')} this season · ${formatExactMoney(source.amount ?? 0)}`
            : 'No lines this season'}
        </p>
        {change !== '' && <p className={KIT_POPEN_META}>{`Last change: ${change}`}</p>}
      </div>
      <div className={RIGHT_PANEL}>
        {editing ? (
          <WhoPaysEditor
            source={source}
            funds={funds}
            terms={terms}
            year={year}
            canPickCampSide={canPickCampSide}
            onCancel={() => setEditing(false)}
            onDone={(words, picked) => {
              setEditing(false)
              onDone(words, picked)
            }}
          />
        ) : (
          <>
            <p className={KIT_PHEAD}>What you can change</p>
            {editable ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={source.side === 'undecided' ? KIT_BTN : KIT_BTN2}
                  onClick={() => setEditing(true)}
                >
                  {source.side === 'undecided' ? 'Say who pays…' : 'Change who pays…'}
                </button>
              </div>
            ) : (
              <p className={KIT_POPEN_META}>
                {canDecide
                  ? `Read only for you: a line ${camp}'s own aid pays is finance's to change.`
                  : 'Read only for you.'}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
