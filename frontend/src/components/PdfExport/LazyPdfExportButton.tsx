/**
 * LazyPdfExportButton — single-click download.
 *
 * Reads the cabins as they stand (see cabinRosters.ts), lazy-loads
 * @react-pdf/renderer and BunkPlanReport on first click, generates the PDF
 * as a Blob, and triggers a browser download via a synthetic <a> click.
 * Browser settings (e.g. "always ask where to save") control whether the
 * OS save-as dialog appears.
 */
import { useState } from 'react'
import toast from '../../kit/toast'
import { solverService } from '../../services/solver'
import type { ImpossibilityReport, ValidationStatistics } from '../../services/solver'
import type { PostCheckIssue } from '../issueClassifier'
import { BUTTON_LOOK } from '../../kit/buttonLooks'
import { useApiWithAuth } from '../../hooks/useApiWithAuth'
import { fetchCabinRosters } from './cabinRosters'

interface LazyPdfExportButtonProps {
  sessionCmId: number
  /** The plan that was checked; absent for CampMinder's own cabins. */
  scenarioId?: string | undefined
  sessionName: string
  year: number
  plannerName: string
  statistics: ValidationStatistics
  /** Absent until Check Bunking has it, or when it could not be read: the export then reads it itself. */
  impossibilityReport: ImpossibilityReport | undefined
  issues?: PostCheckIssue[]
  /** When Check Bunking ran. */
  checkedAt?: string
  /** Optional branded logo URL (e.g. /local/assets/camp-logo.png) for the PDF cover. */
  logoUrl?: string
}

// Lowercase, hyphenate whitespace, strip anything outside [a-z0-9-_] so the
// resulting <a download="..."> attribute is safe on Windows/macOS/Linux and in
// Safari/Chrome/Firefox. Falls back to "session" if the input is all-junk.
function sanitizeForFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-_]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return cleaned || 'session'
}

export function LazyPdfExportButton({
  sessionCmId,
  scenarioId,
  ...report
}: LazyPdfExportButtonProps) {
  const [busy, setBusy] = useState(false)
  const { fetchWithAuth } = useApiWithAuth()

  async function handleClick() {
    if (busy) return
    setBusy(true)
    let url: string | null = null
    let a: HTMLAnchorElement | null = null
    try {
      const [{ pdf }, { BunkPlanReport }, rosters, impossibilityReport] = await Promise.all([
        import('@react-pdf/renderer'),
        import('./BunkPlanReport'),
        fetchCabinRosters({ sessionCmId, year: report.year, scenarioId, fetchWithAuth }),
        // Never an empty report in its place: it is what tells a family's keep-aparts from their other requests.
        report.impossibilityReport ??
          solverService
            .preValidateRequests(sessionCmId, report.year, fetchWithAuth)
            .then((r) => r.impossibility_report),
      ])
      const filename = `bunk-plan-${sanitizeForFilename(report.sessionName)}-${report.year}.pdf`
      const blob = await pdf(
        <BunkPlanReport {...report} impossibilityReport={impossibilityReport} rosters={rosters} />
      ).toBlob()
      url = URL.createObjectURL(blob)
      a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
    } catch (err) {
      console.error('PDF export failed', err)
      toast.error('PDF export failed. Please try again.')
    } finally {
      if (a && a.parentNode) a.parentNode.removeChild(a)
      // Defer revoke so the browser has a tick to start fetching the blob.
      // Safari and older Firefox can cancel the download otherwise.
      if (url) {
        const blobUrl = url
        setTimeout(() => URL.revokeObjectURL(blobUrl), 0)
      }
      setBusy(false)
    }
  }

  return (
    <button type="button" onClick={handleClick} disabled={busy} className={BUTTON_LOOK.emeraldSm}>
      {busy ? 'Preparing PDF…' : 'Export PDF'}
    </button>
  )
}
