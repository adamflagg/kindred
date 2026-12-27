import type { ReactNode } from 'react'
import { useLocation } from 'react-router'
import { KIT_TABBAR } from '../../kit/tokens'
import { PageTab, PAGE_TAB_BAR } from '../../kit/PageTab'
import { Home, Users, Link2, UsersRound, type LucideIcon } from 'lucide-react'
import { keepSeason } from '../../utils/programUrls'
import type { ValidTab } from '../../utils/sessionUtils'
import type { Bunk, Camper } from '../../types/app-types'
import SessionLastUploadChip from './SessionLastUploadChip'

export interface TabItem {
  id: ValidTab
  label: string
  icon: LucideIcon
}

/** A count is undefined when its read failed: the tab then shows no number, never "(0)". */
interface CreateTabsOptions {
  camperCount: number | undefined
  requestCount: number | undefined
}

// eslint-disable-next-line react-refresh/only-export-components -- Utility function for tab creation
export function createTabs({ camperCount, requestCount }: CreateTabsOptions): TabItem[] {
  const withCount = (label: string, count: number | undefined) =>
    count === undefined ? label : `${label} (${count})`
  return [
    { id: 'bunks', label: 'Bunks', icon: Home },
    { id: 'campers', label: withCount('Campers', camperCount), icon: Users },
    { id: 'requests', label: withCount('Requests', requestCount), icon: Link2 },
    { id: 'friends', label: 'Graph', icon: UsersRound },
  ]
}

interface SessionTabsProps {
  sessionId: string
  activeTab: ValidTab
  camperCount: number | undefined
  requestCount: number | undefined
  canManage?: boolean
  sessionCmId?: number
  agSessionCmIds?: number[]
  sessionName?: string
  /** For the "What's new" window: who is placed where. */
  campers?: Camper[]
  bunks?: Bunk[]
  /** The open tab's figures, at the free end of the row (`AreaFilterBar` on Bunks). */
  figures?: ReactNode
}

export default function SessionTabs({
  sessionId,
  activeTab,
  camperCount,
  requestCount,
  canManage = true,
  sessionCmId,
  agSessionCmIds,
  sessionName,
  campers,
  bunks,
  figures,
}: SessionTabsProps) {
  const { search } = useLocation()
  const tabs = createTabs({ camperCount, requestCount }).filter(
    (tab) => tab.id !== 'requests' || canManage
  )

  return (
    <nav className={KIT_TABBAR}>
      <div className={PAGE_TAB_BAR['row-figures']}>
        {tabs.map((tab) => (
          <PageTab
            key={tab.id}
            look="pill"
            to={keepSeason(`/summer/session/${sessionId}/${tab.id}`, search)}
            active={activeTab === tab.id}
            icon={tab.icon}
          >
            {tab.label}
          </PageTab>
        ))}
        {figures}
        {sessionName !== undefined && (
          <SessionLastUploadChip
            sessionCmId={sessionCmId}
            agSessionCmIds={agSessionCmIds ?? []}
            sessionName={sessionName}
            campers={campers ?? []}
            bunks={bunks ?? []}
          />
        )}
      </div>
    </nav>
  )
}
