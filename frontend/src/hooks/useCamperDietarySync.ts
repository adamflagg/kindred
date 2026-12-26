import { createJobSync } from './createSyncMutation'

/**
 * Hook for running the camper dietary extraction sync.
 */
export const useCamperDietarySync = createJobSync('camper_dietary')
