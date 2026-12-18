import { useSessionLineageAudit } from '../../hooks/useSessionLineageAudit'

/**
 * The Sessions card's one lineage line: an amber warning when the session matching list is not
 * loaded, so renamed sessions read as new everywhere. Renders nothing otherwise (or while
 * loading). The card deliberately shows no counts or lists of unmatched or length-changed
 * sessions (owner, first preview); the audit endpoint still returns them for a later view.
 */
export function SessionLineageAuditLine() {
  const { data } = useSessionLineageAudit()
  if (!data || data.loaded) return null
  return (
    <div className="text-xs font-medium text-amber-600 dark:text-amber-400">
      Session matching list not loaded — renamed sessions will read as new in year-over-year
      reports.
    </div>
  )
}
