/**
 * The Audit Log tab's visual grammar, lifted from the approved mockup v8 and the
 * real components it cites: the toolbar is SyncTab.tsx's (:455-491), the table
 * SheetsTab.tsx's (:199-233), buttons lodgingStyles.ts's. Every colour is a
 * semantic token or is paired with its `dark:` counterpart; auditStyles.test.ts
 * holds that line. `text-xs` is the floor (lodgingStyles.ts).
 */
import type { ChipTone } from '../../../kit/chipLooks'
import type { AuditType } from '../../../types/auditLog'

/** The type pill's colour, one per type (mockup v8 .c-*). */
export const TYPE_TONE: Record<AuditType, ChipTone> = {
  access: 'purple-100.purple-700.d-purple-900_30.purple-400',
  roles: 'emerald-100.emerald-700.d-emerald-900_30.emerald-300',
  view_as: 'amber-100.amber-700.d-amber-900_30.amber-300',
  settings: 'sky-100.sky-700.d-sky-900_35.sky-300',
  pb_admin: 'red-100.red-700.d-red-900_30.red-300',
  sign_in: 'muted.muted-foreground.nodark',
}
