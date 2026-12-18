/**
 * IntentTabs - Reusable tab bar for multi-intent phase detail panels.
 *
 * Renders a horizontal tab bar where each item has a target_name label.
 * Used by Phase2Detail and Phase3Detail.
 */

import { PageTab, PAGE_TAB_BAR } from '../../../kit/PageTab'

interface IntentTabsProps<T extends { target_name: string }> {
  items: T[]
  activeTab: number
  onTabChange: (idx: number) => void
}

export function IntentTabs<T extends { target_name: string }>({
  items,
  activeTab,
  onTabChange,
}: IntentTabsProps<T>) {
  if (items.length <= 1) return null

  return (
    <div className={PAGE_TAB_BAR['underline-blue']}>
      {items.map((item, idx) => (
        <PageTab
          key={idx}
          look="underline-blue"
          active={activeTab === idx}
          onClick={() => onTabChange(idx)}
          role="tab"
          aria-label={item.target_name}
          aria-selected={activeTab === idx}
        >
          {item.target_name}
        </PageTab>
      ))}
    </div>
  )
}
