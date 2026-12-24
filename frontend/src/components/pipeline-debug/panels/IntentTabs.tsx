/**
 * IntentTabs - Reusable tab bar for multi-intent phase detail panels.
 *
 * Renders a horizontal tab bar where each item has a target_name label.
 * Used by Phase2Detail and Phase3Detail.
 */

import { PageTab, PAGE_TAB_BAR } from '../../../kit/PageTab'

interface IntentTabsProps<T extends { target_name: string; tab_label?: string }> {
  items: T[]
  activeTab: number
  onTabChange: (idx: number) => void
}

export function IntentTabs<T extends { target_name: string; tab_label?: string }>({
  items,
  activeTab,
  onTabChange,
}: IntentTabsProps<T>) {
  if (items.length <= 1) return null

  return (
    <div>
      <p className="text-muted-foreground mb-1 text-xs font-medium">Requests in this text</p>
      <div className={PAGE_TAB_BAR['sub-well']}>
        {items.map((item, idx) => {
          // A trace can record no name; the panels say "unnamed", and the number tells two such tabs apart.
          const name = item.tab_label ?? item.target_name
          const label = name === '' ? `unnamed ${String(idx + 1)}` : name
          return (
            <PageTab
              key={idx}
              look="sub"
              active={activeTab === idx}
              onClick={() => onTabChange(idx)}
              role="tab"
              aria-label={label}
              aria-selected={activeTab === idx}
            >
              {label}
            </PageTab>
          )
        })}
      </div>
    </div>
  )
}
