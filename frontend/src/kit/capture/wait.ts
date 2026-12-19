/**
 * Timeout for every async wait in a capture test. Testing Library's 1000 ms default
 * flaked in CI (a lodging admin wait took 1135 ms). 4000, not 5000: Vitest's test timeout
 * is 5000 ms, so a wait that never resolves fails with Testing Library's DOM dump instead
 * of a bare "Test timed out".
 */
export const CAPTURE_WAIT = { timeout: 4000 } as const
