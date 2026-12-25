// Storage format: { [year:sessionCmId]: scenarioId }. CampMinder reuses session ids every season.
// Until 2026-12 the key was the session id alone, so an entry like that may belong to any season.
export const SCENARIO_STORAGE_KEY = 'kindred.scenarioBySession'

function readStore(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SCENARIO_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function writeStore(store: Record<string, string>): void {
  try {
    localStorage.setItem(SCENARIO_STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Swallow storage errors (QuotaExceededError, SecurityError, etc.).
    // Persistence is best-effort; the app continues without it.
  }
}

const seasonKey = (sessionCmId: number, year: number) => `${year}:${sessionCmId}`

/** The season's own choice, else one saved before seasons were kept apart: check it is in the season's list. */
export function getStoredScenarioId(sessionCmId: number, year: number): string | null {
  if (!sessionCmId) return null
  const store = readStore()
  return store[seasonKey(sessionCmId, year)] ?? store[String(sessionCmId)] ?? null
}

export function setStoredScenarioId(sessionCmId: number, scenarioId: string, year: number): void {
  if (!sessionCmId) return
  const store = readStore()
  store[seasonKey(sessionCmId, year)] = scenarioId
  // An old entry for this scenario has now found its season.
  const oldKey = String(sessionCmId)
  if (store[oldKey] === scenarioId) Reflect.deleteProperty(store, oldKey)
  writeStore(store)
}

export function clearStoredScenarioId(sessionCmId: number, year: number): void {
  if (!sessionCmId) return
  const store = readStore()
  Reflect.deleteProperty(store, seasonKey(sessionCmId, year))
  writeStore(store)
}
