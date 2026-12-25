import { Segmented } from '../../kit/Segmented'
import { type GenderScope, type GenderTab, scopeToTab, tabToScope } from './genderFilter'

export interface GenderTabBarProps {
  gender: GenderScope
  agAvailable: boolean
  onSelect: (scope: GenderScope) => void
}

export default function GenderTabBar({ gender, agAvailable, onSelect }: GenderTabBarProps) {
  const tabs: GenderTab[] = (['All', 'Boys', 'Girls'] as GenderTab[]).concat(
    agAvailable ? ['AG'] : []
  )
  return (
    <Segmented
      label="Filter by gender"
      className="max-sm:hidden"
      value={scopeToTab(gender)}
      options={tabs.map((tab) => ({ value: tab, label: tab }))}
      onChange={(tab) => onSelect(tabToScope(tab))}
    />
  )
}
