import type { ReactNode } from 'react'

import type { AidSection, AidTab } from '../../../config/aidNav'
import { PageTab, PAGE_TAB_BAR } from '../../../kit/PageTab'
import { aidHref, type AidView } from '../view/asOf'

/**
 * A section's tabs, in the URL (§3.6), in SessionTabs' pill grammar; the season and as-of travel along. `right`
 * (Season, spec §4) sits on the same line after the tabs: actions never get a row of their own.
 */
export function AidTabNav({
  section,
  tabs,
  view,
  right,
  counts,
}: {
  section: AidSection
  tabs: readonly AidTab[]
  view: AidView
  right?: ReactNode | undefined
  /** A number drawn after a tab's label, by slug (To place's open lines); missing or 0 draws none. */
  counts?: Readonly<Record<string, number | undefined>> | undefined
}) {
  return (
    <nav className={PAGE_TAB_BAR['rule-row']}>
      {tabs.map((tab) => (
        <PageTab
          key={tab.slug}
          look="pill"
          to={aidHref(`${section.path}/${tab.slug}`, view)}
          active="route"
          count={(counts?.[tab.slug] ?? 0) > 0 ? counts?.[tab.slug] : undefined}
        >
          {tab.label}
        </PageTab>
      ))}
      {right !== undefined && right !== null && (
        <div className="ml-auto flex items-center gap-2">{right}</div>
      )}
    </nav>
  )
}
