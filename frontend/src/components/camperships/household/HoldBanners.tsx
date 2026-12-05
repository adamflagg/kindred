import type { ReactNode } from 'react'

import type { ApiAidHouseholdPage, ApiAidHouseholdRequest } from '../../../types/api-types'
import { StatusPill } from '../kit/Pills'
import { camperOf, groupHolds, holdWords, joinNames } from './householdModel'

/**
 * The hold banners (§6.3 item 3; main spec §10.5): one per hold on the page's requests (a problem several campers share is one banner naming them), with its
 * words, the camper and the server's message. They are page content, not chrome (§4.1). `actions`
 * puts each hold's actions in place (PR 8).
 */
export function HoldBanners({
  page,
  actions,
}: {
  page: ApiAidHouseholdPage
  actions?: ((request: ApiAidHouseholdRequest, code: string) => ReactNode) | undefined
}) {
  const holds = groupHolds(page.requests)
  if (holds.length === 0) return null
  return (
    <div className="space-y-3">
      {holds.map(({ key, hold, requests }) => (
        // D25: the mock's .holdb grammar, one line with its fix at the right.
        <div
          key={key}
          className="flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-[10px] border border-red-200 bg-red-50 px-3 py-2 text-[13px] dark:border-red-900/50 dark:bg-red-900/20"
        >
          <StatusPill tone="red">{holdWords(hold.code)}</StatusPill>
          <b>{joinNames(requests.map(camperOf))}</b>
          <span>{hold.message}</span>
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
