import { formatGradeOrdinal } from '../../utils/gradeUtils'
import { CamperNameButton } from '../impossibility/CamperNameButton'

export const LINE = 'text-[13.5px] leading-5'
/** The columns are the list's, so they stand under each other whatever the longest name is. */
export const ROW_LIST =
  'divide-border grid grid-cols-[minmax(190px,max-content)_minmax(0,1fr)_auto] gap-x-4 divide-y'
/** A row of `ROW_LIST`. */
export const TWO_LINES = `col-span-3 grid grid-cols-subgrid items-baseline px-4 py-2 ${LINE}`

interface NamedCamper {
  cm_id: number
  /** Missing for a camper who is not on the board. */
  name?: string | undefined
  grade?: number | undefined
  gender?: string | null | undefined
}

/** "Jasper Delacroix (M) 5th". The name is a button where it opens something. */
export function CamperName({
  camper,
  onSelect,
}: {
  camper: NamedCamper
  onSelect: ((cmId: string) => void) | undefined
}) {
  const name = camper.name ?? `#${String(camper.cm_id)}`
  return (
    <span className="whitespace-nowrap">
      <span className="text-foreground font-semibold">
        {onSelect ? <CamperNameButton cmId={camper.cm_id} name={name} onSelect={onSelect} /> : name}
      </span>
      <span className="text-muted-foreground text-xs">
        {' '}
        {camper.gender && `(${camper.gender}) `}
        {formatGradeOrdinal(camper.grade)}
      </span>
    </span>
  )
}
