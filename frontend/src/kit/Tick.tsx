import { Checkbox } from './Checkbox'

/**
 * The household checklist tick: the kit's one check box (`Checkbox`) on a small line of its own.
 */

/** The label: a 12.5px line that greys and shows cursor-not-allowed when its real checkbox is disabled. */
const TICK =
  'inline-flex items-center gap-[5px] whitespace-nowrap text-[12.5px] has-[:disabled]:cursor-not-allowed has-[:disabled]:text-muted-foreground'
/** A checklist box and its words. */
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
      <Checkbox
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
      {aside ? <span className="text-muted-foreground">{` ${aside}`}</span> : null}
    </label>
  )
}

/** The same tick to read only: nothing can press it. The caller formats the aside and names the test id. */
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
      <span inert aria-hidden="true" className="inline-flex">
        <Checkbox checked={on} readOnly />
      </span>
      {label}
      {aside ? <span className="text-muted-foreground">{` ${aside}`}</span> : null}
    </span>
  )
}
