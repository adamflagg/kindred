import { createContext, useCallback, useContext } from 'react'
import { csvFilename, type RowsMode } from '../components/metrics/exportFilename'

/** What an Analytics page's files say was picked; empty outside Analytics, and where a page reads every cabin. */
export const PickInFilesContext = createContext('')

/** `csvFilename`, with what the pickers hold said after the view: "2027-session-details-session-2-quests-2026-12-31.csv". */
export function useCsvFilename(): typeof csvFilename {
  const picked = useContext(PickInFilesContext)
  return useCallback(
    (year: number, label: string | undefined, mode?: RowsMode) =>
      csvFilename(year, [label ?? 'campers', picked].filter(Boolean).join(' '), mode),
    [picked]
  )
}
