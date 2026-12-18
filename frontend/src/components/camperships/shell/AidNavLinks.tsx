import { useLocation } from 'react-router'

import { visibleSections, type AidSection } from '../../../config/aidNav'
import { useAidAsOf } from '../../../hooks/camperships/useAidAsOf'
import { useYear } from '../../../hooks/useCurrentYear'
import { usePermissions } from '../../../hooks/usePermissions'
import { NavLinkItem } from '../../../kit/AppNav'
import { aidHref } from '../view/asOf'

const LIVE = { kind: 'live' } as const

function isActive(section: AidSection, pathname: string): boolean {
  return pathname === section.path || pathname.startsWith(`${section.path}/`)
}

/**
 * Camperships' nav (D7 as amended by D64 and D65): Today · Requests · Grants · Money · Season ·
 * Reports, each shown only to who may open it. No Campers link. Users · Manage are not here:
 * they live in the user menu for every program (owner ruling 2026-10-01).
 */
export function AidNavLinks() {
  const { pathname } = useLocation()
  const { hasPermission } = usePermissions()
  const year = useYear()
  const asOf = useAidAsOf()
  return (
    <>
      {visibleSections({ hasPermission }).map((section) => (
        <NavLinkItem
          key={section.key}
          // Today is live only (D20): its link never carries the page's as-of.
          to={aidHref(section.path, { year, asOf: section.key === 'today' ? LIVE : asOf })}
          active={isActive(section, pathname)}
        >
          {section.label}
        </NavLinkItem>
      ))}
    </>
  )
}
