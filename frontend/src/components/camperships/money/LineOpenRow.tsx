import { useState } from 'react'

import { getCampNameShort } from '../../../config/branding'
import type { ApiAidFund, ApiAidFundTerms, ApiAidSourceRow } from '../../../types/api-types'
import { CS_BODY, CS_BTN, CS_BTN2, CS_PANEL_RULE, CS_PHEAD, CS_POPEN_META } from '../kit/csType'
import { formatMoney } from '../kit/money'
import { canChangeWhoPays, isArchived, NOT_AID } from './fundersModel'
import { lastChangeWords } from './sourcesModel'
import { WhoPaysEditor } from './WhoPaysEditor'

/**
 * An opened Funders row's indent: with the detail line's own 12px, its panels start 34px in, under the line's words
 * past the caret (mock `td.cf-detail` padding-left 34px).
 */
export const OPEN_INDENT = 'pl-[22px]'
/** Two panels side by side, in the To place opened row's grammar (ToPlaceOpenRow, R-A). */
export const TWO_PANELS = `grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] items-stretch text-sm ${OPEN_INDENT}`
export const LEFT_PANEL = `flex min-w-0 flex-col gap-1 border-r pr-4 ${CS_PANEL_RULE}`
export const RIGHT_PANEL = 'flex min-w-0 flex-col gap-2 pl-4'

const plural = (n: number, one: string, many = `${one}s`) => `${String(n)} ${n === 1 ? one : many}`

/**
 * One CampMinder line, opened (mock `whoPaysPanel`): left, the line and who pays it now; right, "Say who pays…" /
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
  const payer = funds.find((f) => f.key === source.payer)
  const lines = source.lines ?? 0
  const change = lastChangeWords(source.last_change)
  const editable = canDecide && canChangeWhoPays(source, canPickCampSide)

  const who =
    source.side === 'undecided' || source.payer === '' ? (
      <b className="text-foreground font-semibold">not decided yet</b>
    ) : source.payer === NOT_AID ? (
      <b className="text-foreground font-semibold">Not aid</b>
    ) : (
      <>
        <b className="text-foreground font-semibold">
          {payer === undefined
            ? source.payer
            : isArchived(payer)
              ? `${payer.name} (archived)`
              : payer.name}
        </b>
        {source.side === 'camp' ? ` (${camp}'s own aid)` : ' (outside)'}
      </>
    )

  return (
    <div data-testid="line-panel" className={TWO_PANELS}>
      <div className={LEFT_PANEL}>
        <p className={CS_PHEAD}>This line in CampMinder</p>
        <p className={CS_BODY}>{source.description}</p>
        <p className={CS_POPEN_META}>
          {lines > 0
            ? `${plural(lines, 'line')} this season · ${formatMoney(source.amount ?? 0)}`
            : 'No lines this season'}
        </p>
        <p className={CS_POPEN_META}>
          {'Who pays: '}
          {who}
        </p>
        {change !== '' && <p className={CS_POPEN_META}>{`Last change: ${change}`}</p>}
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
            <p className={CS_PHEAD}>What you can change</p>
            {editable ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={source.side === 'undecided' ? CS_BTN : CS_BTN2}
                  onClick={() => setEditing(true)}
                >
                  {source.side === 'undecided' ? 'Say who pays…' : 'Change who pays…'}
                </button>
              </div>
            ) : (
              <p className={CS_POPEN_META}>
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
