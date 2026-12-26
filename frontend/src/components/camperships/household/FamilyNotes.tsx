import type { ApiAidHouseholdPage } from '../../../types/api-types'
import { HH_AMBER_NOTE, HH_NOTE } from '../../../kit/kitStyles'
import { HouseholdChip } from '../../../kit/Pills'
import {
  familyNotes,
  householdChip,
  householdChipName,
  joinNames,
  multiHousehold,
} from './householdModel'

/**
 * What the server warns of about the family's own income and expenses, once, above the request cards (owner answer 138,
 * 2026-12-24: every sibling's card said it). Nothing here holds an award: the holds are the banners above.
 */
export function FamilyNotes({ page }: { page: ApiAidHouseholdPage }) {
  const notes = familyNotes(page)
  if (notes.length === 0) return null
  return (
    <div data-testid="family-notes" className="space-y-1 px-3.5">
      {notes.map((note) => (
        <p key={note.key} className={`${HH_AMBER_NOTE} flex flex-wrap items-center gap-x-1.5`}>
          {/* Two households' incomes are two facts: the chip says whose this is. */}
          {multiHousehold(page) && (
            <HouseholdChip
              index={householdChip(page, note.householdCmId) ?? 0}
              name={householdChipName(page, note.householdCmId)}
            />
          )}
          <span>
            {note.message}
            {note.campers.length > 0 && (
              <span className={HH_NOTE}>{` · ${joinNames(note.campers)}`}</span>
            )}
          </span>
        </p>
      ))}
    </div>
  )
}
