import { createContext } from 'react'

/** Lines a page's notes add under every table it copies or saves, for a figure the table alone would not explain. */
export const FileNotes = createContext<readonly string[]>([])
