import { Check, type LucideIcon } from 'lucide-react'

/** A menu's row that explains itself: an icon, what it does, and a line on what that means. Use it in a `PopoverCard`. */
export function MenuRow({
  icon: Icon,
  label,
  detail,
  on = false,
  disabled = false,
  onClick,
}: {
  readonly icon: LucideIcon
  readonly label: string
  readonly detail: string
  /** It is already so: a tick at the end. */
  readonly on?: boolean
  readonly disabled?: boolean
  readonly onClick: () => void
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      className="hover:bg-muted/60 text-foreground flex w-full cursor-pointer items-start gap-2.5 rounded-[9px] px-2.5 py-[7px] text-left text-[13px] leading-[18px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
      onClick={onClick}
    >
      <Icon className="text-bark-500 dark:text-bark-300 mt-0.5 h-[15px] w-[15px] flex-none" />
      <span className="min-w-0 flex-1">
        {label}
        <span className="text-muted-foreground block text-[11.5px] leading-[1.35] font-normal">
          {detail}
        </span>
      </span>
      {on && (
        <Check
          data-testid="menu-row-on"
          className="text-forest-500 dark:text-forest-300 mt-0.5 h-[15px] w-[15px] flex-none"
        />
      )}
    </button>
  )
}
