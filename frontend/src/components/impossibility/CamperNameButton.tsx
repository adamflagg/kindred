import { BUTTON_LOOK } from '../../kit/buttonLooks'

interface CamperNameButtonProps {
  cmId: number
  name: string
  /** Receives the stringified CampMinder ID — matches CamperDetailsPanel.camperId. */
  onSelect: (id: string) => void
  /** Render a plain span instead of an interactive button (e.g. when the surrounding context can't open the details panel). */
  disabled?: boolean
}

export function CamperNameButton({
  cmId,
  name,
  onSelect,
  disabled = false,
}: CamperNameButtonProps) {
  if (disabled) {
    // Muted color signals "this name would normally be clickable, but isn't
    // right now" (e.g. SolverDebug with no session selected) — distinct from
    // regular foreground text so users don't try to click expecting the same
    // affordance as the enabled state.
    return <span className="text-muted-foreground">{name}</span>
  }
  return (
    <button
      type="button"
      onClick={() => onSelect(String(cmId))}
      aria-label={`Open details for ${name}`}
      className={BUTTON_LOOK.dottedNameLink}
    >
      {name}
    </button>
  )
}
