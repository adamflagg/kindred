import type { ReactNode } from 'react'

import type { ApiAidHouseholdPage, ApiAidHouseholdRequest } from '../../../types/api-types'
import { StatusPill } from '../kit/Pills'
import { formsDisagreeWords } from './formsModel'
import {
  camperOf,
  FORMS_CODES,
  groupHolds,
  holdWords,
  joinNames,
  type HoldDetail,
} from './householdModel'

/**
 * The forms-disagree banner says every answer the forms disagree on, with each form's figure (owner
 * feedback on #3387; NOD-FD-1 = B): income and the other answers in one sentence.
 */
const detailOf =
  (page: ApiAidHouseholdPage): HoldDetail =>
  (request, hold) =>
    FORMS_CODES.has(hold.code) ? formsDisagreeWords(page, request.row.household_cm_id) : null

/** With no figures to show, the forms banner says every merged hold's own message, once each. */
const formsMessages = (requests: readonly ApiAidHouseholdRequest[]): string =>
  [
    ...new Set(
      requests.flatMap((r) =>
        r.row.holds.filter((h) => FORMS_CODES.has(h.code)).map((h) => h.message)
      )
    ),
  ].join(' · ')

/**
 * The hold banners (§6.3 item 3; main spec §10.5): one per hold on the page's requests (a problem
 * several campers share is one banner naming them), with its words, the camper, the server's message
 * and any detail. They are page content, not chrome (§4.1). `actions` puts each hold's actions in
 * place (PR 8). The forms disagreeing (income included) is one banner per household (NOD-FD-1 = B,
 * owner 12-08): its figures stand in for the server's messages, and `formsActions` gets every request
 * in it and whether an income answer is still open.
 */
export function HoldBanners({
  page,
  actions,
  formsActions,
}: {
  page: ApiAidHouseholdPage
  actions?: ((request: ApiAidHouseholdRequest, code: string) => ReactNode) | undefined
  formsActions?:
    ((requests: ApiAidHouseholdRequest[], incomeOpen: boolean) => ReactNode) | undefined
}) {
  const holds = groupHolds(page.requests, detailOf(page))
  if (holds.length === 0) return null
  return (
    <div className="space-y-3">
      {holds.map(({ key, hold, requests, detail, forms }) => {
        // A grouped hold is unreleasable or a warn with no request-scoped fix, so its actions are the
        // same on every member: the first stands for all. The forms banner's act on all of them.
        const slot =
          forms === null
            ? actions?.(requests[0] as ApiAidHouseholdRequest, hold.code)
            : formsActions?.(requests, forms.incomeOpen)
        return (
          // D25: the mock's .holdb grammar, one line with its fix at the right.
          <div
            key={key}
            className="flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-[10px] border border-red-200 bg-red-50 px-3 py-2 text-[13px] dark:border-red-900/50 dark:bg-red-900/20"
          >
            <StatusPill tone="red">
              {holdWords(forms === null ? hold.code : 'household_answer_conflict')}
            </StatusPill>
            {/* A camper at two sessions is two requests but one name (owner ruling on #3387). */}
            <b>{joinNames([...new Set(requests.map(camperOf))])}</b>
            {/* The words take the room left and wrap inside it, so the fix stays at the right of the first line. */}
            <span className="min-w-0 flex-1">
              {forms !== null ? (
                (detail ?? formsMessages(requests))
              ) : (
                <>
                  {hold.message}
                  {detail !== null && <span className="ml-2 font-semibold">{detail}</span>}
                </>
              )}
            </span>
            {/* A reason form opened in the slot takes its own full-width line, on the banner's green tint. */}
            {slot !== undefined && slot !== null && (
              <div className="ml-auto has-[form]:ml-0 has-[form]:basis-full">{slot}</div>
            )}
          </div>
        )
      })}
    </div>
  )
}
