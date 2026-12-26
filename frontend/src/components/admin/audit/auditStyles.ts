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
  access: 'purple',
  roles: 'ok',
  view_as: 'amber',
  settings: 'sky',
  pb_admin: 'red',
  sign_in: 'stone',
}
