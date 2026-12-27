import { createJobSync } from './createSyncMutation'

/**
 * Hook for running the family camp derived tables computation sync.
 */
export const useFamilyCampDerivedSync = createJobSync('family_camp_derived')
