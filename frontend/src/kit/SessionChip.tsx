/**
 * A session line's words as a button (design-language rule 30; Form intake B4, owner 2026-12-08): underlined, with a
 * trailing ›, so it reads as clickable at rest. `fix` tints the chip whose session holds the row's fix. Without
 * `onClick` it is plain text. The click reaches the grid row, so the row opens and the page draws the editor the chip
 * asked for in its detail line, as a row action does (rule 20).
 */
import type { ReactNode } from 'react'

import { SESSION_CHIP, SESSION_CHIP_FIX } from './kitType'

export type SessionChipFix = keyof typeof SESSION_CHIP_FIX

export function SessionChip({
  children,
  title,
  onClick,
  fix,
}: {
  children: ReactNode
  title: string
  onClick?: (() => void) | undefined
  fix?: SessionChipFix | undefined
}) {
  if (onClick === undefined) return <span title={title}>{children}</span>
  return (
    <button
      type="button"
      title={title}
      className={fix === undefined ? SESSION_CHIP : `${SESSION_CHIP} ${SESSION_CHIP_FIX[fix]}`}
      onClick={onClick}
    >
      {children}
      {/* inline-block: a parent's underline never reaches an atomic inline box (no-underline alone does nothing). */}
      <span className="ml-[5px] inline-block font-bold no-underline">›</span>
    </button>
  )
}
