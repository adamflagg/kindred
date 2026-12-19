import { ToolbarStatus } from '../../../kit/Toolbar'
import type { RequestsStatus } from './requestsStatus'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

// A tone REPLACES the slot's muted ink: with both on the element, the muted one won and a result read grey.
const TONE = { muted: 'muted', ok: 'okStrong', warn: 'warnStrong' } as const

/**
 * Requests' one status slot (design-language §5–6): the words of requestsStatus, truncating, the full
 * words in the title, with a ✕ for a result that can be dismissed. It is the toolbar's right group's
 * only part that shrinks.
 */
export function StatusSlot({
  status,
  onDismiss,
}: {
  status: RequestsStatus | null
  onDismiss: (which: 'result' | 'march') => void
}) {
  if (status === null) return null
  const dismiss = status.dismiss
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <ToolbarStatus tone={TONE[status.tone]} title={status.title}>
        {status.text}
      </ToolbarStatus>
      {dismiss !== undefined && (
        <button
          type="button"
          aria-label="Dismiss"
          title="Dismiss"
          className={`${BUTTON_LOOK.mutedTextXsStatusSlot} flex-none`}
          onClick={() => onDismiss(dismiss)}
        >
          ✕
        </button>
      )}
    </span>
  )
}
