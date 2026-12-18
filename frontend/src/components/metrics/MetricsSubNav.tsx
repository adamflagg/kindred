/**
 * MetricsSubNav - Secondary navigation for metrics sub-pages
 * Pattern: AreaFilterBar.tsx - segmented control inside container
 */
import { useLocation } from 'react-router'
import type { LucideIcon } from 'lucide-react'
import { usePermissions } from '../../hooks/usePermissions'
import type { PermissionValue } from '../../constants/permissions'
import { PageTab, PAGE_TAB_BAR } from '../../kit/PageTab'

export interface SubNavItem {
  id: string
  label: string
  icon: LucideIcon
  path: string
  permission?: PermissionValue
}

interface MetricsSubNavProps {
  items: SubNavItem[]
}

export default function MetricsSubNav({ items }: MetricsSubNavProps) {
  const location = useLocation()
  const { hasPermission } = usePermissions()

  const visibleItems = items.filter((item) => !item.permission || hasPermission(item.permission))

  // Determine active item based on current path
  const getActiveId = () => {
    for (const item of visibleItems) {
      if (location.pathname === item.path) {
        return item.id
      }
    }
    // Default to first item if no exact match
    return visibleItems[0]?.id ?? ''
  }

  const activeId = getActiveId()

  return (
    <nav className={PAGE_TAB_BAR['sub-rule']}>
      <div className={PAGE_TAB_BAR['sub-well']}>
        {visibleItems.map((item) => {
          const Icon = item.icon
          const isActive = activeId === item.id
          return (
            <PageTab
              key={item.id}
              look="sub"
              to={item.path + location.search}
              active={isActive}
              icon={Icon}
            >
              {item.label}
            </PageTab>
          )
        })}
      </div>
    </nav>
  )
}
