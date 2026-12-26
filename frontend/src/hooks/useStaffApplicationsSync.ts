import { createJobSync } from './createSyncMutation'

/**
 * Hook for running the staff applications extraction sync.
 */
export const useStaffApplicationsSync = createJobSync('staff_applications')
