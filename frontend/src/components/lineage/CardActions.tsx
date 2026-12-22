import { Check, Link2, Search } from 'lucide-react'
import { KIT_ROW_BTN, KIT_ROW_BTN_MAIN, KIT_ROW_BTN_QUIET } from '../../kit/tokens'
import { actionsFor, type Action, type ActionKind } from './cardFacts'
import type { EditRequest, Session } from './lineageIndex'

export interface CardActionProps {
  readonly onEdit: (request: EditRequest) => Promise<void>
  /** Opens the picker for "Pick a match" and "Change link"; without one, those two are not drawn. */
  readonly onPick?: ((session: Session) => void) | undefined
  readonly saving: boolean
}

const ICON: Partial<Record<ActionKind, typeof Check>> = {
  link: Link2,
  pick: Search,
  change: Search,
  keep: Check,
}

function lookOf(action: Action, main: Action | undefined): string {
  if (action === main) return KIT_ROW_BTN_MAIN
  return action.kind === 'new' || action.kind === 'not_same' ? KIT_ROW_BTN_QUIET : KIT_ROW_BTN
}

/** The buttons on a card that asks for something: the rules' own, in their order, with the first as the main one. */
export function CardActions({
  session,
  all,
  onEdit,
  onPick,
  saving,
  labelOf = (action) => action.label,
}: CardActionProps & {
  readonly session: Session
  readonly all: readonly Session[]
  /** Shorter words, for a narrower place than a card. The full ones stay in the tooltip. */
  readonly labelOf?: (action: Action) => string
}) {
  const actions = actionsFor(session, all).filter((a) => a.request !== null || onPick !== undefined)
  // With no likely match there is no main action, and picking one is the thing to do.
  const main = actions.find((a) => a.primary) ?? actions.find((a) => a.kind === 'pick')
  return actions.map((action) => {
    const Icon = ICON[action.kind]
    return (
      <button
        key={action.kind}
        type="button"
        disabled={saving}
        title={action.label}
        className={`${lookOf(action, main)} max-w-full gap-1`}
        onClick={() => {
          if (action.request) void onEdit(action.request)
          else onPick?.(session)
        }}
      >
        {Icon && <Icon className="h-3 w-3 flex-none" />}
        <span className="truncate">{labelOf(action)}</span>
      </button>
    )
  })
}
