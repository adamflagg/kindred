import type { LucideIcon } from 'lucide-react'
import { Sliders } from 'lucide-react'
import type { TabAccess } from './manageTabs'

/** Summer › Setup: how the solver works (#3511). Was Manage › Configuration. */
export const SUMMER_SETUP_PATH = '/summer/setup'

/** Administrators only, as Manage › Configuration was. */
export const SUMMER_SETUP_ACCESS: TabAccess = { kind: 'admin' }

export interface SummerSetupTab {
  id: string
  label: string
  icon: LucideIcon
}

/** The first tab is the one an address opens when it names no tab of its own. */
export const SUMMER_SETUP_TABS: readonly [SummerSetupTab, ...SummerSetupTab[]] = [
  { id: 'optimizer', label: 'Bunk Optimizer', icon: Sliders },
]
