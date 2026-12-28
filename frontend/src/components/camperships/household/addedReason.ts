/**
 * The notes a season's loader stored as the reason of a request it took over from that season's sheet. They name the
 * sheet's row and the loader's own codes, so the screens say each kind plainly. The stored reason stays as it is.
 * Each pattern is the whole note, from the program's name on, so words staff typed around one are never dropped.
 */
const LOADED: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /^registration-only family, no aid form \(.*; CampMinder registration ask; sheet row \d+$/,
    'no aid form, so the ask is the one from the registration',
  ],
  [
    /^[\w* ]+ request; registration ask \(sheet row \d+\)$/,
    'the ask is the one from the registration',
  ],
  [
    /^[\w* ]+ request \(sheet row \d+\); placeholder ask: .*; awaiting registrar$/,
    'it had no ask, so a placeholder went in for the registrar to correct',
  ],
]
const SHEET_ASK =
  /^[\w* ]+ request; ask = sheet row \d+ col [A-Z]+( \(row carries a sibling's id\))?$/

/** Why a request was added: what staff typed as it is, and a loader's note in plain words. */
export function addedReasonWords(reason: string): string {
  const found = LOADED.find(([note]) => note.test(reason))
  if (found !== undefined) return `From the season's sheet: ${found[1]}`
  const sheetAsk = SHEET_ASK.exec(reason)
  if (sheetAsk === null) return reason
  const sibling = sheetAsk[1] === undefined ? '' : '; the sheet had it under a sibling'
  return `From the season's sheet, with its ask${sibling}`
}
