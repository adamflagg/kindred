import { Permission } from '../constants/permissions'
import type { TabAccess } from './manageTabs'

/** Weekend › Setup: the cabin list and the rest of Weekend's own settings (#3511). Was Manage › Family Camp Lodging. */
export const WEEKEND_SETUP_PATH = '/weekend/setup'

/**
 * Confirming cabins, correcting the unit registry and resolving ingest names are
 * bunking staff's work, so this is bunking.manage and not admin, matching the
 * write rules on every lodging_* collection (pb_migrations/1500000130).
 */
export const WEEKEND_SETUP_ACCESS: TabAccess = {
  kind: 'permission',
  codename: Permission.BUNKING_MANAGE,
}
