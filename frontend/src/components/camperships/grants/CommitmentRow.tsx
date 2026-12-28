import { useState } from 'react'

import { useAidWithdrawCommitment } from '../../../hooks/camperships/useAidGrantWrites'
import type { ApiAidGrantRow } from '../../../types/api-types'
import type { AidView } from '../view/asOf'
import { KIT_BTN2, KIT_PMETA } from '../../../kit/tokens'
import { ReasonEditor } from '../money/ReasonEditor'
import { inStaffWords } from '../money/refusal'
import { CommitmentForm } from './CommitmentForm'
import { RegisterOpenRow } from './RegisterOpenRow'

/**
 * An open commitment's opened row, for casework (spec §8.2; D55): the Register's three panels with
 * Edit… and Withdraw… on the right, the form under them. A withdrawal needs a reason (logged); it
 * leaves the calculator's grants from now, and a posted amount stands.
 */
export function CommitmentRow({
  row,
  year,
  view,
  needsCamper,
  recorded,
  onDone,
}: {
  row: ApiAidGrantRow
  year: number
  view: AidView
  needsCamper: ReadonlySet<number>
  /** False: the season's aid requests were never recorded (question 286). */
  recorded: boolean
  onDone: (words: string) => void
}) {
  const withdraw = useAidWithdrawCommitment()
  const [mode, setMode] = useState<'none' | 'edit' | 'withdraw'>('none')
  // R5-3: a finished save or withdraw closes its form (the funder editor's `done` does the same); left open, a
  // second Save would re-read the person's own save and blame "someone" for it.
  const finish = (words: string) => {
    setMode('none')
    onDone(words)
  }
  const actions = (
    <>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={KIT_BTN2}
          disabled={mode !== 'none'}
          onClick={() => setMode('edit')}
        >
          Edit…
        </button>
        <button
          type="button"
          className={KIT_BTN2}
          disabled={mode !== 'none'}
          onClick={() => setMode('withdraw')}
        >
          Withdraw…
        </button>
      </div>
      <div className={KIT_PMETA}>
        When its CampMinder line arrives, the next ledger sync matches it and it leaves
        &quot;committed&quot;.
      </div>
    </>
  )
  const editor =
    mode === 'edit' ? (
      <CommitmentForm year={year} row={row} onCancel={() => setMode('none')} onDone={finish} />
    ) : mode === 'withdraw' ? (
      <ReasonEditor
        label="Why"
        title="Withdraw this commitment"
        submitLabel="Withdraw"
        cancelLabel="Cancel"
        hint="It leaves the Register and the calculator's grants from now; a posted amount stands. Kept in History."
        onCancel={() => setMode('none')}
        onSubmit={async (reason) => {
          await inStaffWords(
            withdraw.mutateAsync({ year, commitmentId: row.commitment_id, reason })
          )
          finish(
            "Commitment withdrawn, with your reason · it leaves the calculator's grants from now"
          )
        }}
      />
    ) : null
  return (
    <RegisterOpenRow
      row={row}
      view={view}
      needsCamper={needsCamper}
      recorded={recorded}
      actions={actions}
      editor={editor}
    />
  )
}
