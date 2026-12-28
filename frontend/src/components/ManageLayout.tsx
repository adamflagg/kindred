import { Outlet, useLocation } from 'react-router'
import { PageTab, PAGE_TAB_BAR } from '../kit/PageTab'
import { ClipboardList } from 'lucide-react'
import { ErrorPanel } from '../kit/States'
import { ErrorBoundary } from './ErrorBoundary'
import { PageBand } from '../kit/PageBand'
import { usePermissions } from '../hooks/usePermissions'
import { MANAGE_TABS, canSeeTab, type ManageTabConfig } from '../config/manageTabs'
import { KIT_BTN } from '../kit/tokens'
import { keepSeason } from '../utils/programUrls'

function ManageLayoutInner() {
  const location = useLocation()
  const { hasPermission, isAdmin } = usePermissions()

  // No blanket admin check here (§2 of the nav-consolidation plan) — this
  // layout hosts tabs with mixed access requirements (some permission-gated,
  // some admin-only), so each tab route guards itself in App.tsx instead
  // (RequirePermission or AdminRoute). A blanket isAdmin check here would
  // lock every non-admin out of Geo/Sheets/Registration too — the
  // exact regression #450 fixed. Do not add one back.
  const visibleTabs = MANAGE_TABS.filter((tab) => canSeeTab(tab.access, { hasPermission, isAdmin }))

  const isTabActive = (tab: ManageTabConfig) => location.pathname.startsWith(tab.path)
  const showTabs = visibleTabs.length > 1

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header */}
      <PageBand
        variant="lander"
        icon={ClipboardList}
        title="Management"
        subtitle="Camp-wide: season setup, exports, sync and the audit log"
      />

      {/* Tabs — only shown if user has access to 2+ sections */}
      {showTabs && (
        <div className={PAGE_TAB_BAR['rule-row']}>
          {visibleTabs.map((tab) => {
            const Icon = tab.icon
            return (
              <PageTab
                key={tab.id}
                look="pill"
                to={keepSeason(tab.path, location.search)}
                active={isTabActive(tab)}
                icon={Icon}
              >
                {tab.label}
              </PageTab>
            )
          })}
        </div>
      )}

      {/* Tab Content */}
      <Outlet />
    </div>
  )
}

export function ManageLayout() {
  return (
    <ErrorBoundary
      fallback={(error, reset) => (
        <div className="mx-auto max-w-7xl p-4 sm:p-6">
          <ErrorPanel
            title="Failed to load Management"
            detail={error.message}
            action={
              <button onClick={reset} className={KIT_BTN}>
                Try Again
              </button>
            }
          />
        </div>
      )}
    >
      <ManageLayoutInner />
    </ErrorBoundary>
  )
}
