import { createJobSync } from './createSyncMutation'

/**
 * Hook for running the campership ledger (aid_postings) sync for one season.
 */
export const useAidPostingsSync = createJobSync('aid_postings')
