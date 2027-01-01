/**
 * The rarer edits of a session, under the More button of its card or of the drawer. Mount it while it is wanted. The
 * button toggles: a click on it while the menu is open is the caller's to close.
 */
import { CalendarArrowUp, Copy, Eraser, SquareDashed, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MenuRow } from '../../kit/MenuRow'
import { MENU_DIVIDER } from '../../kit/menuStyles'
import { acquireOverlayToken, isTopOverlay, releaseOverlayToken } from '../../kit/modalStack'
import type { OverlayToken } from '../../kit/modalStack'
import { PopoverCard } from '../../kit/PopoverCard'
import { useAnchoredOverlay } from '../../kit/useAnchoredOverlay'
import { recordAsker } from './editAnchor'
import { useLightLayer } from './lightLayer'
import { moreItems, type MoreItem } from './moreItems'
import { useLiveSession } from './useLiveSession'
import { WinterSeasonDialog, type WinterSeasonDialogProps } from './WinterSeasonDialog'

export interface MoreMenuProps extends WinterSeasonDialogProps {
  /** The More button it opened from. */
  readonly anchor: HTMLElement
}

const ICON: Readonly<Record<MoreItem['kind'], LucideIcon>> = {
  clear_marker: Eraser,
  mark_placeholder: SquareDashed,
  mark_duplicate: Copy,
  winter: CalendarArrowUp,
}

export function MoreMenu({ anchor, ...dialog }: MoreMenuProps) {
  const [winter, setWinter] = useState(false)
  return winter ? (
    <WinterSeasonDialog {...dialog} />
  ) : (
    <Menu {...dialog} anchor={anchor} onWinter={() => setWinter(true)} />
  )
}

function Menu({
  data,
  id,
  anchor,
  saving,
  onEdit,
  onClose,
  onWinter,
}: MoreMenuProps & { readonly onWinter: () => void }) {
  const session = useLiveSession(data.sessions, id, onClose)
  const { ref, position } = useAnchoredOverlay<HTMLDivElement>({
    open: true,
    // A button a refetch has removed has no place: the menu stays where it was.
    getAnchorRect: () => (anchor.isConnected ? anchor.getBoundingClientRect() : null),
    placement: 'below-end',
    gap: 6,
  })
  useLightLayer()

  const token = useRef<OverlayToken | null>(null)
  useEffect(() => {
    const mine = acquireOverlayToken()
    token.current = mine
    return () => releaseOverlayToken(mine)
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && token.current && isTopOverlay(token.current)) onClose()
    }
    // Not on its own button: closing here would make the click that follows open it again.
    const onMouseDown = (e: MouseEvent) => {
      const at = e.target as Node
      if (!ref.current?.contains(at) && !anchor.contains(at)) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onMouseDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onMouseDown)
    }
  }, [anchor, onClose, ref])

  if (!session) return null

  const choose = ({ request }: MoreItem) => {
    // The row goes away: what opens next hands the focus back to the button. A scroll would close a small confirm.
    anchor.focus({ preventScroll: true })
    // For the winter dialog's edit too: the dialog is gone by the time a question opens.
    recordAsker(anchor)
    if (!request) {
      onWinter()
      return
    }
    onClose()
    void onEdit(request)
  }

  return createPortal(
    <PopoverCard
      ref={ref}
      variant="context-menu"
      role="menu"
      style={{ width: 268, top: position?.top ?? -9999, left: position?.left ?? -9999 }}
    >
      <p className="text-muted-foreground truncate px-2.5 pt-1.5 pb-[5px] text-[11.5px]">
        <b className="text-foreground">{session.name}</b>
        {`, ${session.year}`}
      </p>
      {moreItems(session).map((item) => (
        <div key={item.kind}>
          {item.kind === 'winter' && <div className={MENU_DIVIDER} />}
          <MenuRow
            icon={ICON[item.kind]}
            label={item.label}
            detail={item.detail}
            on={item.on}
            disabled={saving}
            onClick={() => choose(item)}
          />
        </div>
      ))}
    </PopoverCard>,
    document.body
  )
}
