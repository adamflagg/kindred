import { createSyncMutation } from './createSyncMutation'

/**
 * Hook for canceling the currently running sync. The server finishes the job that is running and
 * starts no other, so the cards go on showing that job until it ends.
 */
export const useCancelRunningSync = createSyncMutation({
  endpoint: '/api/custom/sync/running',
  method: 'DELETE',
  displayName: 'Cancel Sync',
  onSuccessMessage: () =>
    'Sync canceled. The job that is running will finish; nothing else will start.',
})
