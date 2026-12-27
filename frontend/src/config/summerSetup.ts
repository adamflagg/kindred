import type { LucideIcon } from 'lucide-react'
import { Sliders, Workflow } from 'lucide-react'
import type { TabAccess } from './manageTabs'

/** Summer › Setup: how the solver and request processing work (#3511). Was Manage › Configuration. */
export const SUMMER_SETUP_PATH = '/summer/setup'

/** Administrators only, as Manage › Configuration was. */
export const SUMMER_SETUP_ACCESS: TabAccess = { kind: 'admin' }

/** The `business_category` a config row carries. A row with none is the solver's. */
export type SetupCategory = 'solver' | 'processing'

export interface SummerSetupTab {
  id: 'optimizer' | 'requests'
  label: string
  icon: LucideIcon
  category: SetupCategory
}

/** The first tab is the one an address opens when it names no tab of its own. */
export const SUMMER_SETUP_TABS: readonly [SummerSetupTab, ...SummerSetupTab[]] = [
  { id: 'optimizer', label: 'Bunk Optimizer', icon: Sliders, category: 'solver' },
  { id: 'requests', label: 'Request Processing', icon: Workflow, category: 'processing' },
]
