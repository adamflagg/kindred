/**
 * GraphControls component
 * Extracted from SocialNetworkGraph.tsx - handles zoom and toggle controls
 */

import type { ReactNode } from 'react'
import {
  Download,
  Eye,
  EyeOff,
  ZoomIn,
  ZoomOut,
  Maximize,
  Maximize2,
  Minimize2,
  HelpCircle,
} from 'lucide-react'
import { MenuPanel } from '../../kit/MenuPanel'
import { menuItemClass } from '../../kit/menuStyles'
import { useEffect, useRef, useState } from 'react'
import { KIT_GLYPH_BTN, KIT_GLYPH_BTN_ON } from '../../kit/tokens'

export interface GraphControlsProps {
  /** Whether labels are visible */
  showLabels: boolean
  /** Toggle label visibility */
  onToggleLabels: () => void
  /** Whether help panel is visible */
  showHelp: boolean
  /** Toggle help panel visibility */
  onToggleHelp: () => void
  /** Whether graph is expanded to fullscreen */
  isExpanded: boolean
  /** Toggle expanded state */
  onToggleExpand: () => void
  /** Zoom in */
  onZoomIn: () => void
  /** Zoom out */
  onZoomOut: () => void
  /** Fit graph to container */
  onFit: () => void
  /** Optional download-as-PNG handler. Receives the mode the user picked. */
  onDownload?: (mode: 'fit' | 'viewport') => void
  /** Optional filter button slot */
  filterButton?: ReactNode
}

export default function GraphControls({
  showLabels,
  onToggleLabels,
  showHelp,
  onToggleHelp,
  isExpanded,
  onToggleExpand,
  onZoomIn,
  onZoomOut,
  onFit,
  onDownload,
  filterButton,
}: GraphControlsProps) {
  return (
    <div className="flex flex-wrap items-center gap-1 sm:gap-2">
      {/* Label toggle: hidden at every width. Its old `flex hidden` never showed it, so the button set (#3803)
          keeps it hidden; showing it is a new control, for its own change. */}
      <button
        onClick={onToggleLabels}
        className={showLabels ? `${KIT_GLYPH_BTN_ON} hidden!` : `${KIT_GLYPH_BTN} hidden!`}
        title={showLabels ? 'Hide labels' : 'Show labels'}
      >
        {showLabels ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
      </button>

      {/* Help Toggle - Hidden on mobile */}
      <button
        onClick={onToggleHelp}
        className={
          showHelp ? `${KIT_GLYPH_BTN_ON} max-sm:hidden` : `${KIT_GLYPH_BTN} max-sm:hidden`
        }
        title="Toggle help information"
      >
        <HelpCircle className="h-4 w-4" />
      </button>

      {/* Filter Button Slot */}
      {filterButton}

      {/* Zoom Controls - Grouped for better touch targets */}
      <div className="border-border bg-background flex items-center rounded-xl border">
        <button onClick={onZoomOut} className={KIT_GLYPH_BTN} title="Zoom out">
          <ZoomOut className="h-4 w-4" />
        </button>
        <button onClick={onFit} className={KIT_GLYPH_BTN} title="Fit to screen">
          <Maximize className="h-4 w-4" />
        </button>
        <button onClick={onZoomIn} className={KIT_GLYPH_BTN} title="Zoom in">
          <ZoomIn className="h-4 w-4" />
        </button>
      </div>

      {/* Download as PNG — only rendered when a handler is wired in */}
      {onDownload && <DownloadMenu onSelect={onDownload} />}

      {/* Expand Toggle */}
      <button
        onClick={onToggleExpand}
        className={isExpanded ? KIT_GLYPH_BTN_ON : KIT_GLYPH_BTN}
        title={isExpanded ? 'Exit expanded view' : 'Expand graph'}
      >
        {isExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
      </button>
    </div>
  )
}

function DownloadMenu({ onSelect }: { onSelect: (mode: 'fit' | 'viewport') => void }) {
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

  function pick(mode: 'fit' | 'viewport') {
    setOpen(false)
    onSelect(mode)
  }

  return (
    <div className="relative" ref={wrapperRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={KIT_GLYPH_BTN}
        title="Download as PNG"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Download className="h-4 w-4" />
      </button>
      {open && (
        <MenuPanel variant="graph-export" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => pick('fit')}
            className={menuItemClass('graph-export')}
          >
            Fit to graph
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => pick('viewport')}
            className={menuItemClass('graph-export')}
          >
            Current view
          </button>
        </MenuPanel>
      )}
    </div>
  )
}
