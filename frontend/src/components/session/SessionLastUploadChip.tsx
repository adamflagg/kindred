import { useState } from 'react'
import { Download } from 'lucide-react'
import { useLastUploadSummary } from '../../hooks/session/useLastUploadSummary'
import SessionUploadChangesModal from './SessionUploadChangesModal'
import { ChipButton } from '../../kit/Chip'
import type { Bunk, Camper } from '../../types/app-types'

interface Props {
  sessionCmId: number | undefined
  agSessionCmIds: number[]
  sessionName: string
  campers: Camper[]
  bunks: Bunk[]
}

export default function SessionLastUploadChip({
  sessionCmId,
  agSessionCmIds,
  sessionName,
  campers,
  bunks,
}: Props) {
  const { runId, uploadedAt, changes, session } = useLastUploadSummary(sessionCmId, agSessionCmIds)
  const [open, setOpen] = useState(false)

  // Render-time correction, same pattern as usePanelParty's render-time
  // clearing (hooks/usePanelParty.ts):
  // when the summary transiently disappears (refetch gap), this early return
  // unmounts the always-mounted dialog below — and a latched `open` would
  // make it re-open itself via Modal's `appear` the moment data returns.
  if (!session || !runId) {
    if (open) setOpen(false)
    return null
  }

  return (
    <>
      <ChipButton
        onClick={() => setOpen(true)}
        shape="lg-2.5x1-sm+border+flex+gap-1.5"
        tone="emerald-50.emerald-800.b-emerald-200.d-emerald-950_40.emerald-300.hov"
        className="ml-auto"
        aria-label="View last upload changes for this session"
      >
        <Download className="h-3.5 w-3.5" />
        <span className="font-semibold">{session.total} new</span>
        {session.needReview > 0 && (
          <span className="font-semibold text-amber-700 dark:text-amber-400">
            · ⚠ {session.needReview} review
          </span>
        )}
      </ChipButton>
      {/* Always mounted once session+runId resolve (kindred#2529): the old
          `{open && ...}` gate unmounted the dialog on the frame the close
          fired, so Modal's exit fade never played. The dialog's query gates
          on isOpen, so mounted-closed it fetches nothing. */}
      <SessionUploadChangesModal
        isOpen={open}
        sessionCmId={sessionCmId ?? 0}
        sessionName={sessionName}
        uploadedAt={uploadedAt}
        changes={changes}
        campers={campers}
        bunks={bunks}
        onClose={() => setOpen(false)}
      />
    </>
  )
}
