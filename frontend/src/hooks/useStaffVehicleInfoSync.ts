import { createJobSync } from './createSyncMutation'

/**
 * Hook for running the staff vehicle info extraction sync.
 */
export const useStaffVehicleInfoSync = createJobSync('staff_vehicle_info')
