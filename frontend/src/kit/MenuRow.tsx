import { Check, type LucideIcon } from 'lucide-react'

import { menuItemClass } from './menuStyles'

/** A menu's row that explains itself: an icon, what it does, and a line on what that means. Use it in a `PopoverCard`. */
export function MenuRow({
  icon: Icon,
  label,
  detail,
  on = false,
  disabled = false,
  button = false,
  onClick,
}: {
  readonly icon: LucideIcon
  readonly label: string
  readonly detail: string
  /** It is already so: a tick at the end. */
  readonly on?: boolean
  readonly disabled?: boolean
  /** In a box that has no `role="menu"`: a plain button. */
  readonly button?: boolean
  readonly onClick: () => void
}) {
  return (
    <button
      type="button"
      role={button ? undefined : 'menuitem'}
      disabled={disabled}
      className={menuItemClass(
        'item',
        'cursor-pointer disabled:cursor-not-allowed disabled:opacity-50'
      )}
      onClick={onClick}
    >
      <Icon className="text-muted-foreground h-4 w-4 flex-none" />
      <span className="min-w-0 flex-1">
        {label}
        <span className="text-muted-foreground block text-[11.5px] leading-[1.35] font-normal">
          {detail}
        </span>
      </span>
      {on && <Check data-testid="menu-row-on" className="text-primary h-4 w-4 flex-none" />}
    </button>
  )
}
