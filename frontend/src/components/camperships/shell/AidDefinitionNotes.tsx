import { useAidDefinitions } from '../../../hooks/camperships/useAidDefinitions'
import { DefinitionNotes } from '../../../kit/DefinitionNotes'
import { StateLine } from '../../../kit/States'

/** The foot of any surface that shows money (§4.8): its numbered notes from the registry. */
export function AidDefinitionNotes({
  surface,
  after = 0,
  extra = [],
  boldTerm = false,
  alsoBold,
  appendToLast,
  appendToNote,
}: {
  surface: string
  /** How many notes the page has before these: they number on from there. */
  after?: number
  /** Notes only this page's rows call for, numbered after the registry's. */
  extra?: readonly string[]
  /** Bold each note's leading "Term:" (Requests; the mock does it there only). */
  boldTerm?: boolean
  /** Second terms the page's mock bolds inside a note (Rounds: "Accepted", "Not yet confirmed:", …). */
  alsoBold?: readonly string[]
  /** Words joined onto the LAST registry note (not a note of their own): a persona's one-line caveat. */
  appendToLast?: string
  /** Words joined onto one registry note by its number (a figure's caveat that must not add a header line). */
  appendToNote?: { n: number | null; text: string }
}) {
  const { notes, isPending, error } = useAidDefinitions(surface)
  // A failed refetch keeps the notes already loaded; the message is for when there are none.
  if (error && notes.length === 0) {
    return (
      <StateLine tone="mutedXs" className="mt-3">
        The definitions for these figures couldn&apos;t load.
      </StateLine>
    )
  }
  if (isPending) return null
  const registry =
    appendToLast === undefined
      ? notes
      : notes.map((note, i) =>
          i === notes.length - 1 ? { ...note, text: `${note.text} ${appendToLast}` } : note
        )
  const withNote = appendToNote
    ? registry.map((note) =>
        note.n === appendToNote.n ? { ...note, text: `${note.text} ${appendToNote.text}` } : note
      )
    : registry
  const all = [...withNote, ...extra.map((text, i) => ({ n: notes.length + i + 1, text }))]
  const numbered = after === 0 ? all : all.map((note) => ({ ...note, n: note.n + after }))
  return (
    <DefinitionNotes notes={numbered} boldTerm={boldTerm} {...(alsoBold ? { alsoBold } : {})} />
  )
}
