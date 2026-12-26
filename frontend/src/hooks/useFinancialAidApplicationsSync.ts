import { createJobSync } from './createSyncMutation'

/**
 * Hook for running the financial aid applications computation sync.
 */
export const useFinancialAidApplicationsSync = createJobSync('financial_aid_applications')
