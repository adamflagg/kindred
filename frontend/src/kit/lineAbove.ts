import { createContext } from 'react'

/**
 * The line "The last refresh failed" that already stands over this part of the page (`QueryGuard`, `Busy`). A part whose
 * own refresh failed too joins it with its Try again and draws no second line. The call gives back how to leave. Null
 * where no such line stands, and inside a `Modal`, which covers the page and its line.
 */
export const lineAboveContext = createContext<((retry: () => void) => () => void) | null>(null)
