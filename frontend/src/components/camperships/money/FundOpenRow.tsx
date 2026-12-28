import { useState } from 'react'

import { getCampNameShort } from '../../../config/branding'
import { KIT_BODY, KIT_BTN, KIT_BTN2, KIT_PHEAD, KIT_POPEN_META } from '../../../kit/tokens'
import { FundEditor, FundStateEditor, type PoolsState } from './FundEditor'
import type { FundersFund } from './fundersModel'
import { LEFT_PANEL, OPEN_INDENT, RIGHT_PANEL, TWO_PANELS } from './LineOpenRow'
import type { Pool } from './sourcesModel'

const plural = (n: number, one: string, many = `${one}s`) => `${String(n)} ${n === 1 ? one : many}`

type Mode = 'none' | 'edit' | 'archive' | 'restore'

/**
 * One fund, opened (mock `funderPanel`): left, what it is and what its lines do; right, Edit… (or Restore… when
 * archived). The editor and the archive or restore step each take the whole opened row. `canEdit` is finance, or
 * development on an outside fund (§9: a camp-side fund's settings are finance's).
 */
export function FundOpenRow({
  row,
  liveLineNames,
  linesHoldArchive,
  year,
  pools,
  poolsState,
  names,
  canEdit,
  canPickCampSide,
  readOnlyWhy,
  onDone,
}: {
  row: FundersFund
  /** Its line names with money in the season shown. */
  liveLineNames: number
  /** The season shown is the current one, whose lines the server counts before it archives. */
  linesHoldArchive: boolean
  year: number
  pools: readonly Pool[]
  poolsState: PoolsState
  names: Readonly<Record<string, string>>
  canEdit: boolean
  canPickCampSide: boolean
  /** What a person who can't edit it reads. */
  readOnlyWhy: string
  onDone: (words: string) => void
}) {
  const camp = getCampNameShort()
  const [mode, setMode] = useState<Mode>('none')
  const { fund } = row
  const done = (words: string) => {
    setMode('none')
    onDone(words)
  }

  if (mode === 'edit') {
    return (
      <div data-testid="fund-panel" className={OPEN_INDENT}>
        <FundEditor
          fund={fund}
          terms={row.terms}
          year={year}
          pools={pools}
          poolsState={poolsState}
          names={names}
          canPickCampSide={canPickCampSide}
          lineNames={row.lineNames}
          liveLineNames={linesHoldArchive ? liveLineNames : 0}
          onCancel={() => setMode('none')}
          onDone={(words) => done(words)}
          onArchive={() => setMode('archive')}
        />
      </div>
    )
  }
  if (mode === 'archive' || mode === 'restore') {
    return (
      <div data-testid="fund-panel" className={OPEN_INDENT}>
        <FundStateEditor fund={fund} action={mode} onCancel={() => setMode('none')} onDone={done} />
      </div>
    )
  }

  return (
    <div data-testid="fund-panel" className={TWO_PANELS}>
      <div className={LEFT_PANEL}>
        <p className={KIT_PHEAD}>
          {row.side === 'camp' ? `${camp}'s own aid program` : 'Outside funder'}
        </p>
        <p className={KIT_BODY}>
          {row.side === 'camp'
            ? 'Counts toward the budget.'
            : row.paysLast
              ? `Pays last: ${camp} awards first, this funder covers what's left.`
              : `Lowers ${camp}'s award dollar for dollar.`}
        </p>
        <p className={KIT_POPEN_META}>
          {`${plural(row.lineNames, 'line name')} in CampMinder · ${String(liveLineNames)} with lines this season`}
        </p>
        <p className={KIT_POPEN_META}>
          {fund.notes.trim() === '' ? 'No notes.' : `Notes: ${fund.notes}`}
        </p>
      </div>
      <div className={RIGHT_PANEL}>
        <p className={KIT_PHEAD}>What you can change</p>
        {!canEdit ? (
          <p className={KIT_POPEN_META}>{readOnlyWhy}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {row.archived ? (
              <button type="button" className={KIT_BTN2} onClick={() => setMode('restore')}>
                Restore…
              </button>
            ) : (
              <button
                type="button"
                className={row.needsGroup ? KIT_BTN : KIT_BTN2}
                onClick={() => setMode('edit')}
              >
                Edit…
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
