import { SwitchButton, SWITCH_WELL } from '../../kit/SwitchButton'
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
  const active = scopeToTab(gender)
  return (
    <div role="group" aria-label="Filter by gender" className={SWITCH_WELL.outline}>
      {tabs.map((tab) => (
        <SwitchButton
          key={tab}
          look="outline"
          on={active === tab}
          type="button"
          onClick={() => onSelect(tabToScope(tab))}
          aria-pressed={active === tab}
        >
          {tab}
        </SwitchButton>
      ))}
    </div>
  )
}
