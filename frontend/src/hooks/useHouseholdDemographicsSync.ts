import { createJobSync } from './createSyncMutation'

/**
 * Hook for running the household demographics computation sync.
 */
export const useHouseholdDemographicsSync = createJobSync('household_demographics')
