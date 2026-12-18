/**
 * The household checklist tick. PROVISIONAL (kit capture 09a): the strings moved verbatim from
 * `householdStyles.ts` (`HH_TICK`, `HH_TICK_BOX`, `HH_TICK_BOX_ON`); C2 decides whether they merge.
 */

/** The label: a 12.5px line that greys and shows cursor-not-allowed when its real checkbox is disabled. */
const TICK =
  'inline-flex items-center gap-[5px] whitespace-nowrap text-[12.5px] has-[:disabled]:cursor-not-allowed has-[:disabled]:text-muted-foreground'
/** The 14px box: forest-700 filled with a white check when on. On a real checkbox, the input itself. */
const TICK_BOX =
  'inline-flex size-3.5 shrink-0 appearance-none items-center justify-center rounded-[3px] border-[1.5px] border-muted-foreground text-[11px] leading-none text-white checked:border-forest-700 checked:bg-forest-700 disabled:cursor-not-allowed disabled:border-muted-foreground/50 disabled:opacity-50 dark:checked:border-forest-400 dark:checked:bg-forest-500'
const TICK_BOX_ON = 'border-forest-700 bg-forest-700 dark:border-forest-400 dark:bg-forest-500'

/** A checklist box: the real checkbox stays the control, drawn as a 14px forest box with a white check. */
export function TickCheck({
  label,
  aside,
  checked,
  disabled,
  onChange,
}: {
  readonly label: string
  readonly aside?: string | null | undefined
  readonly checked: boolean
  readonly disabled: boolean
  readonly onChange: (checked: boolean) => void
}) {
  return (
    <label className={TICK}>
      <span className="relative inline-flex">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          className={TICK_BOX}
        />
        {checked && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] leading-none text-white"
          >
            ✓
          </span>
        )}
      </span>
      {label}
      {aside ? <span className="text-muted-foreground">{` ${aside}`}</span> : null}
    </label>
  )
}

/** The same tick with no input (read-only). The caller formats the aside and names the test id. */
export function TickMark({
  on,
  label,
  aside,
  testId,
}: {
  readonly on: boolean
  readonly label: string
  readonly aside?: string | null | undefined
  readonly testId: string
}) {
  return (
    <span data-testid={testId} className={TICK}>
      <span className={`${TICK_BOX} ${on ? TICK_BOX_ON : ''}`}>{on ? '✓' : ''}</span>
      {label}
      {aside ? <span className="text-muted-foreground">{` ${aside}`}</span> : null}
    </span>
  )
}
