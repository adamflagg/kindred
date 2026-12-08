import type { ReactNode } from 'react'

import type { ApiAidHouseholdPage, ApiAidHouseholdRequest } from '../../../types/api-types'
import { StatusPill } from '../kit/Pills'
import { answerConflictWords, incomeConflictWords } from './formsModel'
import { camperOf, groupHolds, holdWords, joinNames, type HoldDetail } from './householdModel'

/** A conflict says which answer the forms disagree on and each form's figure (owner feedback on #3387; OD-30). */
const detailOf =
  (page: ApiAidHouseholdPage): HoldDetail =>
  (request, hold) =>
    hold.code === 'household_income_conflict'
      ? incomeConflictWords(page, request.row.household_cm_id)
      : hold.code === 'household_answer_conflict'
        ? answerConflictWords(page, request.row.household_cm_id)
        : null

/**
 * The hold banners (§6.3 item 3; main spec §10.5): one per hold on the page's requests (a problem
 * several campers share is one banner naming them), with its words, the camper, the server's message
 * and, for an income conflict, the figures that disagree. They are page content, not chrome (§4.1).
 * `actions` puts each hold's actions in place (PR 8).
 */
export function HoldBanners({
  page,
  actions,
}: {
  page: ApiAidHouseholdPage
  actions?: ((request: ApiAidHouseholdRequest, code: string) => ReactNode) | undefined
}) {
  const holds = groupHolds(page.requests, detailOf(page))
  if (holds.length === 0) return null
  return (
    <div className="space-y-3">
      {holds.map(({ key, hold, requests, detail }) => (
        // D25: the mock's .holdb grammar, one line with its fix at the right.
        <div
          key={key}
          className="flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-[10px] border border-red-200 bg-red-50 px-3 py-2 text-[13px] dark:border-red-900/50 dark:bg-red-900/20"
        >
          <StatusPill tone="red">{holdWords(hold.code)}</StatusPill>
          {/* A camper at two sessions is two requests but one name (owner ruling on #3387). */}
          <b>{joinNames([...new Set(requests.map(camperOf))])}</b>
          {/* The words take the room left and wrap inside it, so the fix stays at the right of the first line. */}
          <span className="min-w-0 flex-1">
            {hold.message}
            {detail !== null && <span className="ml-2 font-semibold">{detail}</span>}
          </span>
          {/* A reason form opened in the slot takes its own full-width line, on the banner's green tint. */}
          {actions && (
            <div className="ml-auto has-[form]:ml-0 has-[form]:basis-full">
              {/* A grouped hold is unreleasable or a warn with no request-scoped fix, so its actions are the same on every member: the first stands for all. */}
              {actions(requests[0] as ApiAidHouseholdRequest, hold.code)}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
