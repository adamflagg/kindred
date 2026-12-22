/** Manage › Session Lineage: the explorer with its edits on, and the question some edits ask first. */
import { useLineageEdit } from '../../hooks/lineage/useLineageEdit'
import { useYear } from '../../hooks/useCurrentYear'
import { useSyncFinishInvalidation } from '../../hooks/useSyncFinishInvalidation'
import { useSyncStatusAPI } from '../../hooks/useSyncStatusAPI'
import { queryKeys } from '../../utils/queryKeys'
import { EditConfirm } from './EditConfirm'
import { LineageExplorer } from './LineageExplorer'

export function LineagePage() {
  const season = useYear()
  const { edit, pending, saving } = useLineageEdit()
  // CampMinder adds, renames and drops sessions; the hourly run brings that in while the page is open.
  const { data: syncStatus } = useSyncStatusAPI()
  useSyncFinishInvalidation(syncStatus, ['sessions'], queryKeys.lineageExplorer())

  return (
    <>
      <LineageExplorer initialSeason={season} onEdit={edit} saving={saving} />
      {/* After the page: an open question takes Escape before the layers of the book. */}
      {pending && (
        <EditConfirm words={pending.words} onYes={pending.confirm} onNo={pending.cancel} />
      )}
    </>
  )
}
