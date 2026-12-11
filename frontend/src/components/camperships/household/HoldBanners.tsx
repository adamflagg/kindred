import type { ReactNode } from 'react'

import type { ApiAidHouseholdPage, ApiAidHouseholdRequest } from '../../../types/api-types'
import { StatusPill } from '../../../kit/Pills'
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

/**
 * The campers' names for a banner that may stack them (owner feedback on #3460): no-break spaces keep
 * each name in one piece, and the last "and" goes with the name after it, so a line breaks only
 * between names and never strands an "and". The names hold no plain space, so the one left is the "and"'s.
 */
const stackableNames = (names: readonly string[]): string =>
  joinNames(names.map((name) => name.replaceAll(' ', '\u00a0'))).replace(' and ', ' and\u00a0')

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
          // D25: the mock's .holdb grammar, one line with its fix at the right. On a desktop-wide page
          // the line never wraps (owner feedback on #3460): the words keep their natural width and the
          // names and actions shrink a hundred times faster, so a long message stacks the names and the
          // actions before it wraps itself; a short one leaves the line as it was. An open reason form
          // wraps the line, to take a line of its own. A narrow page wraps it, the actions dropping to their
          // own line, since the unbreakable names and notes would otherwise squeeze the words to a sliver.
          <div
            key={key}
            className="group flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-[10px] border border-red-200 bg-red-50 px-3 py-2 text-[13px] lg:flex-nowrap lg:has-[form]:flex-wrap dark:border-red-900/50 dark:bg-red-900/20"
          >
            <span className="shrink-0">
              <StatusPill tone="red">
                {holdWords(forms === null ? hold.code : 'household_answer_conflict')}
              </StatusPill>
            </span>
            {/* A camper at two sessions is two requests but one name (owner ruling on #3387). Squeezed,
                the names stack, a whole name to a line. */}
            <b className="shrink-[100]">{stackableNames([...new Set(requests.map(camperOf))])}</b>
            {/* The words take their natural width and wrap inside what is left, so the fix stays at the
                right. Where the line wraps, the words take only the room left, never under 16rem: the actions
                drop to a line of their own first. They sit centred between the names (at the left) and
                the actions (at the right), owner on #3460. */}
            <span className="min-w-64 flex-1 text-center lg:flex-auto lg:group-has-[form]:flex-1">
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
              <div className="ml-auto shrink-[100] has-[form]:ml-0 has-[form]:basis-full">
                {slot}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
