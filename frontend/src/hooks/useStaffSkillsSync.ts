import { createJobSync } from './createSyncMutation'

/**
 * Hook for running the staff skills extraction sync.
 */
export const useStaffSkillsSync = createJobSync('staff_skills')
