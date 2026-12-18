/**
 * Read-only "Previewing as …" note for popout windows.
 *
 * Popouts (post-check, camper details) are opened with window.open, which
 * copies this tab's sessionStorage — so a popout enforces whatever persona was
 * active when it opened, and keeps it after the main tab exits. Popout routes
 * have no app shell, hence no ViewAsSwitcher chip; this note is the only way to
 * see that the window is previewing. It has no controls: exiting happens in
 * the main window.
 */
import { Eye } from 'lucide-react'
import { usePermissions } from '../hooks/usePermissions'
import { viewAsLabel } from '../auth/viewAs'
import { PreviewStrip } from '../kit/AppNav'

export function ViewAsPreviewNote() {
  const { viewAs } = usePermissions()
  if (viewAs === null) return null
  return (
    <PreviewStrip
      variant="popout"
      icon={Eye}
      message={
        <>
          Previewing as {viewAsLabel(viewAs)} · this pop-out keeps the preview it opened with —
          close and reopen it to change
        </>
      }
    />
  )
}
