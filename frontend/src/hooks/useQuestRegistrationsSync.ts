import { createJobSync } from './createSyncMutation'

/**
 * Hook for running the Quest registrations extraction sync.
 */
export const useQuestRegistrationsSync = createJobSync('quest_registrations')
