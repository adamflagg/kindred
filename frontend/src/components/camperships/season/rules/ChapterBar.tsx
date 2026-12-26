import type { ReactNode } from 'react'

import type { ApiAidRulesDraft } from '../../../../types/api-types'
import { PageTab, PAGE_TAB_BAR, PAGE_TAB_PART } from '../../../../kit/PageTab'
import { KIT_BADGE_AMBER } from '../../../../kit/tokens'
import { CHAPTERS, chapterMarks } from './rulesLayout'

/**
 * The chapter bar (spec §6.2 A; rules-v3 "Fix 1"): sticky, two strips (Awards | Setup) on ONE line, 26px strips of
 * 20px chips in every state. It never wraps: past the width it scrolls sideways with no scrollbar (the mock's `.chapbar`).
 * A chip's marks: an amber dot for a draft section, a count of its issues. `children` (the draft / in-effect switch and
 * Open All / Close All) sit at the line's right end.
 */
export function ChapterBar({
  draft,
  inView,
  budgetHref,
  onJump,
  children,
}: {
  /** The draft read, for the marks; null on the version in effect, a receipt or the registrar's view. */
  draft: ApiAidRulesDraft | null
  inView: number | null
  budgetHref: string
  onJump: (n: number) => void
  children?: ReactNode
}) {
  return (
    <nav
      data-testid="chapter-bar"
      // Under the app header, not behind it: the page sets --app-chrome-h to the header's height (useAppChromeHeight).
      className={PAGE_TAB_BAR['jump-bar']}
    >
      {(['Awards', 'Setup'] as const).map((group) => (
        <div key={group} data-testid="chapter-strip" className={PAGE_TAB_BAR.jump}>
          <span className={PAGE_TAB_PART.jumpLabel}>{group}</span>
          {CHAPTERS.filter((c) => c.group === group).map((chapter) => {
            const marks = chapterMarks(chapter, draft)
            return (
              <PageTab
                key={chapter.n}
                look="jump"
                type="button"
                active={chapter.n === inView}
                onClick={() => onJump(chapter.n)}
              >
                {chapter.title}
                {marks.draft && (
                  <span
                    data-testid="chip-dot"
                    className="inline-block size-1.5 rounded-full bg-amber-500 dark:bg-amber-400"
                  />
                )}
                {marks.issues > 0 && (
                  // .cf-chip .cf-pill: 0 5px, 10.5/14, so a badged chip stays 20px like the rest
                  <span
                    className={`${KIT_BADGE_AMBER} !px-[5px] !py-0 !text-[10.5px] !leading-[14px]`}
                  >
                    {marks.issues}
                  </span>
                )}
              </PageTab>
            )
          })}
          {group === 'Setup' && (
            <PageTab look="jump" to={budgetHref} active={false}>
              Budget ›
            </PageTab>
          )}
        </div>
      ))}
      {/* It shrinks before the strips do: its sentence (the discard question, a receipt's line) truncates, the switch and
          the folds stay. A hold's words never truncate (LeadLine). Past that the bar scrolls sideways; the slot never
          shrinks below its controls, which would draw them over the strips. */}
      {children !== undefined && <div className="ml-auto min-w-min flex-1">{children}</div>}
    </nav>
  )
}
