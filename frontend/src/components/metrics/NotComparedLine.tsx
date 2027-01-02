/** The note about a cancelled session, on every page that says it (`utils/notCompared.ts` has the words). */
import type { NotComparedNote } from '../../utils/notCompared'

export function NotComparedLine({
  note,
  className = '',
}: {
  note: NotComparedNote | null
  className?: string
}) {
  if (note === null) return null
  return (
    <p className={`text-muted-foreground text-sm ${className}`}>
      {note.label && <b className="text-foreground font-medium">{note.label}</b>}
      {note.label && ' '}
      {note.text}
    </p>
  )
}
