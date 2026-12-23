import { Link } from 'react-router'

import { KIT_CUT, KIT_LINK_CELL } from '../../../kit/tokens'
import { StatusPill } from '../../../kit/Pills'
import type { FunderFacts } from './developmentModel'

/**
 * A funder line on Development, on ONE line (final mock reports-development): the name (a link to Money ›
 * Funders when the user can open it, cut with an ellipsis) and, at the right of the cell, its facts:
 * `need-based` (muted) or an `incentive` pill, then its groups by short name, "· C&Q, Weekend" (the full names in the
 * title, and that part of it is in no group), and a "no funder yet" pill when no funder claims the source. "needs a
 * group" asks staff to act, so it shows beside the groups too. A line all in no group says why: a "needs a
 * group" pill only when its funder has no group, a "several groups" pill when it pays for more than one, else a
 * muted "· no group" (owner ruling 2026-12-08: an unplaced line takes its funder's one group, so what is left there
 * is placed on a session in no pool, or its family attended none of that group).
 */
export function FunderCell({
  name,
  facts,
  href,
}: {
  readonly name: string
  readonly facts: FunderFacts
  readonly href: string | undefined
}) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className={`${KIT_CUT} min-w-0 flex-initial`}>
        {href === undefined ? (
          name
        ) : (
          <Link to={href} className={KIT_LINK_CELL}>
            {name}
          </Link>
        )}
      </span>
      <span className="text-muted-foreground ml-auto flex flex-none items-center gap-1.5 text-xs">
        {facts.kind === 'incentive' ? (
          <StatusPill tone="purple">incentive</StatusPill>
        ) : (
          <span>need-based</span>
        )}
        {facts.pool !== null && (
          <span
            title={
              facts.noGroup === null
                ? facts.pool.full
                : `${facts.pool.full}; part of it is in no group`
            }
          >
            · {facts.pool.short}
          </span>
        )}
        {facts.noGroup === 'needs a group' && (
          <StatusPill tone="amber" title="No program group yet: set one in Money › Funders">
            needs a group
          </StatusPill>
        )}
        {facts.pool === null && facts.noGroup === 'several groups' && (
          <StatusPill
            tone="amber"
            title="Its funder pays for more than one program group, so a line on no camper has none"
          >
            several groups
          </StatusPill>
        )}
        {facts.pool === null && facts.noGroup === 'no group' && (
          <span title="In no group: placed on a session in no pool, or its family attended none of its funder's group">
            · no group
          </span>
        )}
        {facts.noFunder && (
          <StatusPill tone="amber" title="A CampMinder description no funder claims yet">
            no funder yet
          </StatusPill>
        )}
      </span>
    </span>
  )
}
