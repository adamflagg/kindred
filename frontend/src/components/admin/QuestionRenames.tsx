import type { QuestionRename } from '../../hooks/useSyncStatusAPI'
import { Chip } from '../../kit/Chip'
import { formatShortDate } from '../../kit/dates'
import { syncJobName } from './syncTypes'

/** Analytics is a page and not a job, so it has no card to take a name from. */
const readerName = (id: string) => (id === 'analytics' ? 'Analytics' : syncJobName(id))

function readers(ids: string[]): string {
  const names = ids.map(readerName)
  if (names.length < 2) return `${names.join('')} looks`
  return `${names.slice(0, -1).join(', ')} and ${names.slice(-1).join('')} look`
}

/**
 * The questions CampMinder renamed in the last 30 days, on the Field Definitions card: in amber when a
 * job looks for the question by name, since its column may now stay empty, else in gray.
 */
export function QuestionRenameLines({ renames }: { renames: QuestionRename[] }) {
  return renames.map((rename) => {
    const used = rename.read_by.length > 0
    return (
      <p
        key={rename.cm_id}
        className={`mt-1 text-xs break-words ${used ? 'font-medium text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}
      >
        Renamed {formatShortDate(rename.day)}: “{rename.old_name}”, now “{rename.new_name}”.
        {used && ` ${readers(rename.read_by)} for it by name.`}
      </p>
    )
  })
}

/** Their count, for the Global Definitions header: that section is closed when the page opens. */
export function QuestionRenameMark({ renames }: { renames: QuestionRename[] }) {
  if (renames.length === 0) return null
  return (
    <Chip shape="pill" tone={renames.some((r) => r.read_by.length > 0) ? 'amber' : 'stone'}>
      {renames.length} {renames.length === 1 ? 'question' : 'questions'} renamed
    </Chip>
  )
}
