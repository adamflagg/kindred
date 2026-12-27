import { createJobSync } from './createSyncMutation'

/**
 * Hook for running the lodging assignment ingest.
 */
export const useLodgingAssignmentsSync = createJobSync('lodging_assignments')
