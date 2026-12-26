import { createJobSync } from './createSyncMutation'

/**
 * Hook for running the camper transportation extraction sync.
 */
export const useCamperTransportationSync = createJobSync('camper_transportation')
