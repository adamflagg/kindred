import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { PageBand } from './PageBand'
import { KIT_POPEN_TEXT, KIT_STOP_LINE } from './tokens'

/**
 * The head of a board, Summer's and Weekend's (owner, 2026-12-28, question 287: "2 without numbers"): the green band of
 * Camperships' headings at the same 80px, with the title switcher and, under it, which scenario is open. The actions
 * stand at the right end. The tabs follow 4px below, plain.
 */
export function SessionHead({
  icon,
  title,
  tag,
  line,
  actions,
  alert,
  tabsBelow = true,
  printHidden = false,
}: {
  readonly icon: LucideIcon
  /** The `TitleSwitcher`. */
  readonly title: ReactNode
  /** After the title, in the heading: the weekend's kind. */
  readonly tag?: ReactNode
  /** The 20px line under the title: the scenario and its words. The band keeps its room while it is empty. */
  readonly line?: ReactNode
  readonly actions: ReactNode
  /** What went wrong with an action. It can be long, so it stands under the band. */
  readonly alert?: ReactNode
  /** The tab row follows, 4px below. While a page has none yet (loading, not found), its panel keeps clear of the band. */
  readonly tabsBelow?: boolean
  /** The Housing tab prints a board of its own instead. */
  readonly printHidden?: boolean
}) {
  return (
    <header className={`${tabsBelow ? 'mb-1' : 'mb-4'} ${printHidden ? 'print:hidden' : ''}`}>
      <PageBand
        variant="board"
        icon={icon}
        title={title}
        titleAside={tag}
        note={line}
        stats={actions}
      />
      {alert !== undefined && (
        <p
          role="alert"
          className={`${KIT_STOP_LINE} ${KIT_POPEN_TEXT} text-foreground my-2 px-3 py-2`}
        >
          {alert}
        </p>
      )}
    </header>
  )
}
