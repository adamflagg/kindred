import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'

import { PAGE_BUTTON, PAGER_BUTTON, PAGER_BUTTON_CURRENT, pageWindow } from './paginationParts'

/**
 * Inline pager: count plus chevron ends, no rows-per-page. PROVISIONAL (kit capture 13): captured
 * as-is from admin/users/UsersTable.tsx. The count words and the page state stay in the module.
 * The gap marker carries no class, unlike Pagination's.
 */
export function PagerInline({
  count,
  page,
  pages,
  onPageChange,
  placementClass,
  testId,
}: {
  readonly count: ReactNode
  readonly page: number
  readonly pages: number
  readonly onPageChange: (page: number) => void
  /** The module's placement: 'border-border border-l pl-3' or 'ml-auto'. */
  readonly placementClass: string
  readonly testId?: string | undefined
}) {
  return (
    <div
      data-testid={testId}
      className={`text-muted-foreground flex items-center gap-2 pr-3.5 text-sm ${placementClass}`}
    >
      <span className="tabular-nums">{count}</span>
      {pages > 1 && (
        <>
          <button
            type="button"
            className={PAGER_BUTTON}
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          {pageWindow(page, pages).map((p, i) =>
            p === 'gap' ? (
              <span key={`gap-${String(i)}`}>…</span>
            ) : (
              <button
                key={p}
                type="button"
                className={p === page ? PAGER_BUTTON_CURRENT : PAGE_BUTTON}
                onClick={() => onPageChange(p)}
              >
                {p}
              </button>
            )
          )}
          <button
            type="button"
            className={PAGER_BUTTON}
            disabled={page >= pages}
            onClick={() => onPageChange(page + 1)}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </>
      )}
    </div>
  )
}
