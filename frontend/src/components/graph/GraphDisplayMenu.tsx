import { useEffect, useRef, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { MenuPanel } from '../../kit/MenuPanel'
import { menuItemClass } from '../../kit/menuStyles'

export interface GraphDisplayMenuProps {
  showBubbles: boolean
  onToggleBubbles: (next: boolean) => void
  showUnits: boolean
  onToggleUnits: (next: boolean) => void
  crossScope: boolean
  onToggleCrossScope: (next: boolean) => void
}

export default function GraphDisplayMenu({
  showBubbles,
  onToggleBubbles,
  showUnits,
  onToggleUnits,
  crossScope,
  onToggleCrossScope,
}: GraphDisplayMenuProps) {
  const [open, setOpen] = useState(false)
  const wrapperRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onDocClick(e: MouseEvent) {
      if (!wrapperRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [open])

  return (
    <div className="relative" ref={wrapperRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="bg-muted hover:bg-muted/80 flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-sm transition-colors sm:py-2"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <SlidersHorizontal className="h-4 w-4" />
        <span className="hidden sm:inline">Display</span>
      </button>
      {open && (
        <MenuPanel variant="graph-display" role="menu">
          <label className={menuItemClass('graph-option')}>
            <input
              type="checkbox"
              className="rounded"
              checked={showBubbles}
              onChange={(e) => onToggleBubbles(e.target.checked)}
            />
            Bunk bubbles
          </label>
          <label className={menuItemClass('graph-option')}>
            <input
              type="checkbox"
              className="rounded"
              checked={showUnits}
              onChange={(e) => onToggleUnits(e.target.checked)}
            />
            Unit grouping
          </label>
          <label className={menuItemClass('graph-option')}>
            <input
              type="checkbox"
              className="rounded"
              checked={crossScope}
              onChange={(e) => onToggleCrossScope(e.target.checked)}
            />
            Show cross-scope edges
          </label>
        </MenuPanel>
      )}
    </div>
  )
}
