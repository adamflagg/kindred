/**
 * One lineage edit at a time in this browser tab, an Undo included. It is kept outside the page, because the Undo of a
 * save can be pressed after the page was left, and a page opened again meanwhile must wait for it.
 */
let running = false
const listeners = new Set<() => void>()

function set(next: boolean) {
  running = next
  for (const tell of listeners) tell()
}

export const editRunning = (): boolean => running

export function onEditRunning(tell: () => void): () => void {
  listeners.add(tell)
  return () => listeners.delete(tell)
}

/** Runs `work`, and opens again however it ends. False when another edit is running: `work` was not started. */
export async function oneEdit(work: () => Promise<void>): Promise<boolean> {
  if (running) return false
  set(true)
  try {
    await work()
  } finally {
    set(false)
  }
  return true
}
