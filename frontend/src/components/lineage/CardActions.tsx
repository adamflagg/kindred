import { Check, EqualNot, Eraser, Link2, Search, Sparkle, Unlink } from 'lucide-react'
import {
  KIT_BTN,
  KIT_BTN2,
  KIT_ROW_BTN,
  KIT_ROW_BTN_MAIN,
  KIT_ROW_BTN_QUIET,
} from '../../kit/tokens'
import { actionsFor, type Action, type ActionKind } from './cardFacts'
import { recordAsker } from './editAnchor'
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

/** The drawer has the room to give every edit its icon. */
const WIDE_ICON: typeof ICON = {
  ...ICON,
  change: Link2,
  link_instead: Link2,
  new: Sparkle,
  unlink: Unlink,
  not_same: EqualNot,
  clear_marker: Eraser,
}

function lookOf(action: Action, main: Action | undefined, wide: boolean): string {
  if (wide) return action === main ? KIT_BTN : KIT_BTN2
  if (action === main) return KIT_ROW_BTN_MAIN
  return action.kind === 'new' || action.kind === 'not_same' ? KIT_ROW_BTN_QUIET : KIT_ROW_BTN
}

/** A session's buttons: the rules' own, in their order, with the first as the main one. */
export function CardActions({
  session,
  all,
  onEdit,
  onPick,
  saving,
  labelOf = (action) => action.label,
  wide = false,
}: CardActionProps & {
  readonly session: Session
  readonly all: readonly Session[]
  /** Shorter words, for a narrower place than a card. The full ones stay in the tooltip. */
  readonly labelOf?: (action: Action) => string
  /** The drawer's full-size buttons, not a card's small ones. */
  readonly wide?: boolean
}) {
  const actions = actionsFor(session, all).filter((a) => a.request !== null || onPick !== undefined)
  // With no likely match there is no main action, and picking one is the thing to do.
  const main = actions.find((a) => a.primary) ?? actions.find((a) => a.kind === 'pick')
  return actions.map((action) => {
    const Icon = (wide ? WIDE_ICON : ICON)[action.kind]
    return (
      <button
        key={action.kind}
        type="button"
        disabled={saving}
        title={action.label}
        className={`${lookOf(action, main, wide)} max-w-full gap-1`}
        onClick={(e) => {
          recordAsker(e.currentTarget)
          if (action.request) void onEdit(action.request)
          else onPick?.(session)
        }}
      >
        {Icon && <Icon className={`${wide ? 'h-3.5 w-3.5' : 'h-3 w-3'} flex-none`} />}
        <span className="truncate">{labelOf(action)}</span>
      </button>
    )
  })
}
