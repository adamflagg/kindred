import { ChevronDown, Copy, Download } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { DefRef } from './DefinitionNotes'
import { acquireOverlayToken, isTopOverlay, releaseOverlayToken } from './modalStack'
import { KIT_BTN_CSV, KIT_BTN_CSV_ON_WHITE, KIT_GLYPH_BTN } from './tokens'

const ICON = 'text-muted-foreground h-3.5 w-3.5 flex-none'

/** `kit` is the button every page draws. `ghostIcon` is the cabin card's, where only an icon fits (captured, C1). */
export type CsvLook = 'kit' | 'ghostIcon'

/**
 * Download CSV (design-language §4; kit CF.csv): the small 26px button, the same on every page and
 * always last on its row. With a `menu` (Requests › Needs an offer › R1: the March File) it is a split
 * button whose 22px caret opens the menu; Esc and a press outside close it. The control and its menu
 * sit at z-50, above the screen box's sticky headers (z-40).
 */
export function CsvButton({
  onDownload,
  menu,
  label = 'Download CSV',
  title,
  disabled = false,
  look = 'kit',
  onWhite = false,
  className,
  note,
}: {
  readonly onDownload: () => void
  readonly menu?: ReactNode
  readonly label?: string
  readonly title?: string
  readonly disabled?: boolean
  readonly look?: CsvLook
  /** On a white dialog or card: green, so it does not vanish (without a menu). */
  readonly onWhite?: boolean
  /** Placement on its row only (`ml-auto`), without a menu. */
  readonly className?: string
  /** The footnote number beside the label, without a menu. */
  readonly note?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const hasMenu = menu !== undefined
  // The menu going away (a view change) closes it, so it never reopens by itself when it returns.
  if (!hasMenu && open) setOpen(false)
  useEffect(() => {
    if (!open) return
    // The open menu takes Esc for itself, before the page's own listener: the row opened under it stays (bug 106).
    const token = acquireOverlayToken()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !isTopOverlay(token)) return
      event.stopPropagation()
      setOpen(false)
    }
    const onPress = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', onPress)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('mousedown', onPress)
      releaseOverlayToken(token)
    }
  }, [open])

  if (look === 'ghostIcon') {
    return (
      <button onClick={onDownload} className={KIT_GLYPH_BTN} title={title}>
        <Download className="h-4 w-4" />
      </button>
    )
  }
  if (!hasMenu) {
    const face = onWhite ? KIT_BTN_CSV_ON_WHITE : KIT_BTN_CSV
    return (
      <button
        type="button"
        className={className === undefined ? face : `${face} ${className}`}
        title={title}
        disabled={disabled}
        onClick={onDownload}
      >
        <Download className={onWhite ? 'h-3.5 w-3.5 flex-none' : ICON} />
        {label}
        {note !== undefined && <DefRef n={note} />}
      </button>
    )
  }
  return (
    <div ref={ref} className="relative z-50 inline-flex flex-none">
      <button type="button" className={`${KIT_BTN_CSV} rounded-r-none`} onClick={onDownload}>
        <Download className={ICON} />
        {label}
      </button>
      <button
        type="button"
        aria-label="More downloads"
        title="More downloads"
        className={`${KIT_BTN_CSV} w-[22px] justify-center rounded-l-none border-l-0 px-0 ${open ? 'bg-muted' : ''}`}
        onClick={() => setOpen((was) => !was)}
      >
        <ChevronDown className={ICON} />
      </button>
      {open && (
        <div
          data-testid="csv-menu"
          onClick={() => setOpen(false)}
          className="border-border bg-card text-card-foreground absolute top-full right-0 z-50 mt-1 min-w-72 rounded-[10px] border p-1 shadow-lg"
        >
          <button
            type="button"
            onClick={onDownload}
            className="hover:bg-muted block w-full rounded-md px-2.5 py-1 text-left"
          >
            <span className="flex items-center gap-2 text-[12.5px] leading-[18px] font-semibold">
              <Download className={ICON} />
              {label}
            </span>
            <span className="text-muted-foreground mt-0.5 ml-[22px] block text-xs">
              This list, as filtered
            </span>
          </button>
          <hr className="border-border mx-1.5 my-1" />
          {menu}
        </div>
      )}
    </div>
  )
}

/** Copy (kit CF.copy): the same small button, for a report table's tab-separated copy. */
export function CopyButton({
  onCopy,
  title,
  disabled = false,
  copied = false,
}: {
  readonly onCopy: () => void
  readonly title?: string
  readonly disabled?: boolean
  /** Just copied: the button says so in place, at the same fixed width, so nothing on the row moves. */
  readonly copied?: boolean
}) {
  return (
    <button
      type="button"
      className={`${KIT_BTN_CSV} w-[80px] justify-center`}
      title={title}
      disabled={disabled}
      onClick={onCopy}
    >
      {copied ? null : <Copy className={ICON} />}
      {copied ? '✓ Copied' : 'Copy'}
    </button>
  )
}
