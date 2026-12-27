/** The fields `classify_push` compares beside the name. */
interface WriteInRow {
  readonly occupant_name: string
  readonly unit_name: string
  readonly note?: string | undefined
  readonly party_size?: number | null | undefined
  readonly write_in_key?: string | undefined
}

const headcount = ({ party_size: size }: WriteInRow) =>
  size == null ? 'no headcount' : `${String(size)} ${size === 1 ? 'person' : 'people'}`

const noteRoomAndLink: ReadonlyArray<(row: WriteInRow) => string> = [
  ({ note = '' }) => (note.trim() === '' ? 'no note' : `note: ${note.trim()}`),
  (row) => row.unit_name,
  (row) => (row.write_in_key ? 'Jotform linked' : 'no Jotform'),
]

/**
 * What differs, after a name both sides have in the cabin. The server calls it
 * a conflict when only the headcount, the note, the room or the Jotform link
 * differs, and two equal names under "Conflicts" would read as a mistake.
 */
export function WriteInDifference({
  row,
  otherSide,
  sizeShown = false,
}: {
  row: WriteInRow
  otherSide: readonly WriteInRow[]
  /** The line has the headcount already. */
  sizeShown?: boolean
}) {
  const namesakes = otherSide.filter(
    (other) => other.occupant_name.trim() === row.occupant_name.trim()
  )
  if (namesakes.length === 0) return null
  const differing = (sizeShown ? noteRoomAndLink : [headcount, ...noteRoomAndLink])
    .filter((say) => namesakes.every((other) => say(other) !== say(row)))
    .map((say) => say(row))
  if (differing.length === 0) return null
  return <span className="text-muted-foreground font-normal"> {differing.join(', ')}</span>
}
