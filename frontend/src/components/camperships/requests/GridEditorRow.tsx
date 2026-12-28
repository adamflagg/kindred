import { KIT_LINK_SM } from '../../../kit/tokens'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useAidEditorPreview } from '../../../hooks/camperships/useAidEditorPreview'
import type { ApiAidGridRow } from '../../../types/api-types'
import { campToday } from '../../../kit/dates'
import { REASON_POLICY } from '../editor/editor'
import type { PreviewHousehold } from '../editor/editorPreview'
import { isTypingAttempt } from '../../../kit/keyboard'
import { RequestEditor } from '../editor/RequestEditor'
import type { WalkEditorProps } from '../editor/useEditorWalk'
import { appealTarget, askNote } from './gridEditor'

function AppealEditor({
  row,
  initialAmount,
  walk,
}: {
  row: ApiAidGridRow
  initialAmount: number | null
  walk: WalkEditorProps
}) {
  // The grid knows only the row's own household by name; another payer reads "Another household".
  const householdOf = useCallback(
    (householdCmId: number): PreviewHousehold =>
      householdCmId === row.household_cm_id
        ? { chip: null, name: row.family_name }
        : { chip: null, name: null },
    [row.household_cm_id, row.family_name]
  )
  const { preview, onAmountChange } = useAidEditorPreview(row.request_id, 2, householdOf)
  return (
    <RequestEditor
      familyName={row.family_name}
      householdCmId={row.household_cm_id}
      personCmId={row.person_cm_id}
      amountLabel="Round 2 ask"
      initialAmount={initialAmount}
      policy={REASON_POLICY.appeal_ask}
      initialNote={askNote(row, 2)}
      today={campToday()}
      preview={preview}
      onAmountChange={onAmountChange}
      layout="panel"
      {...walk}
    />
  )
}

/**
 * Why no ask can be keyed on this row, in the server's words (#2997), shown only once someone tries
 * to type on it (owner fast-follow (a), 10-03; `isTypingAttempt`), not every time it opens. A save
 * refused on a row that can no longer be keyed always shows, with Dismiss.
 */
function Refusal({ why, walk }: { why: string; walk: WalkEditorProps }) {
  const [tried, setTried] = useState(false)
  const sentenceRef = useRef<HTMLSpanElement>(null)
  // The sentence grows the opened row after DataTable scrolled it into view on opening, so a row
  // walked to with ↓ (flush with the box's bottom) would show it out of sight (scan K2, #3000).
  useEffect(() => {
    if (tried) sentenceRef.current?.scrollIntoView({ block: 'nearest' })
  }, [tried])
  useEffect(() => {
    if (tried) return
    const onKey = (event: KeyboardEvent) => {
      if (isTypingAttempt(event)) setTried(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tried])
  if (!tried && walk.saveError === null) return null
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      {tried && (
        <span ref={sentenceRef} className="text-muted-foreground">
          {why}
        </span>
      )}
      {walk.saveError !== null && (
        // A refused save can leave a row nothing can be keyed on (posted or cancelled meanwhile):
        // with no editor to clear it, "Dismiss" does (Esc's clear), so it can't hold every exit.
        <>
          <span className="text-amber-700 dark:text-amber-400">{`Couldn't save: ${walk.saveError}`}</span>
          <button type="button" className={KIT_LINK_SM} onClick={walk.onCancel}>
            Dismiss
          </button>
        </>
      )}
    </div>
  )
}

/**
 * The opened row's editing part (§4.6; D22; Decision 13): the Round 2 ask as a full-width panel
 * under the detail text, or why none can be keyed here. The detail line above it names and links
 * the household, once.
 */
export function GridEditorRow({ row, walk }: { row: ApiAidGridRow; walk: WalkEditorProps }) {
  const target = appealTarget(row)
  if (target.kind === 'appeal') {
    return (
      <AppealEditor
        key={row.request_id}
        row={row}
        initialAmount={target.initialAmount}
        walk={walk}
      />
    )
  }
  return <Refusal key={row.request_id} why={target.why} walk={walk} />
}
