import type { CSSProperties, InputHTMLAttributes, ReactNode, Ref } from 'react'

/**
 * The app's one check box and radio (owner, 2026-12-31): the browser's own box in camp green, 14px, dark in dark
 * mode. `className` is PLACEMENT ONLY (margins), appended after it.
 */
const BOX =
  'accent-primary size-3.5 flex-none cursor-pointer align-middle [color-scheme:light] disabled:cursor-not-allowed dark:[color-scheme:dark]'

/** Compare's changed box. */
const CHANGED = 'outline-2 outline-offset-1 outline-amber-500 dark:outline-amber-400'

const SWATCH = {
  md: 'block h-6 w-6 rounded-full transition-all',
  sm: 'block h-5 w-5 rounded-full transition-all',
} as const

/** The non-empty parts joined by one space; `undefined` when nothing is left, so no class attribute renders. */
function classes(...parts: Array<string | false | undefined>): string | undefined {
  const joined = parts.filter(Boolean).join(' ')
  return joined === '' ? undefined : joined
}

type BoxProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  readonly ref?: Ref<HTMLInputElement>
}

/** `className` is PLACEMENT ONLY. `changed` appends the amber outline. */
export function Checkbox({
  changed,
  className,
  ref,
  ...rest
}: BoxProps & {
  readonly changed?: boolean
}): ReactNode {
  return (
    <input
      type="checkbox"
      {...rest}
      className={classes(BOX, className, changed && CHANGED)}
      ref={ref}
    />
  )
}

/**
 * The same box as a mark, in a list whose rows are ticked by clicking the row (`PickerMulti`): the click and the
 * keyboard stay the row's. `part` is the browser's own dash, for a row some of whose own are ticked.
 */
export function RowTick({
  on,
  part = false,
  className,
  style,
}: {
  readonly on: boolean
  readonly part?: boolean
  readonly className?: string
  readonly style?: CSSProperties
}): ReactNode {
  return (
    <Checkbox
      checked={on}
      readOnly
      tabIndex={-1}
      aria-hidden
      data-testid="tick"
      ref={(box) => {
        if (box) box.indeterminate = part && !on
      }}
      className={classes('pointer-events-none', className) ?? ''}
      style={style}
    />
  )
}

export function Radio({
  look,
  className,
  ref,
  ...rest
}: BoxProps & {
  /**
   * `hidden` takes the browser's radio off the screen where the label around it draws the choice.
   * KEPT (kindred#2379): it is the control, not text for a screen reader.
   */
  readonly look?: 'hidden'
}): ReactNode {
  return (
    <input
      type="radio"
      {...rest}
      className={classes(look === 'hidden' ? 'sr-only' : BOX, className)}
      ref={ref}
    />
  )
}

/**
 * A colour swatch as a real radio behind a styled span.
 *
 * KEPT (kindred#2379): `sr-only` on the `<input>` hides its default browser radio rendering while the
 * coloured `<span>` is the visible, clickable affordance; delete the class and a raw grey radio button
 * appears next to every swatch. The `<span className="sr-only">` naming span is the input's only
 * accessible name (`getByRole('radio', { name: 'Indigo' })` in the weekend tests). `label` is the
 * colour's name; the caller looks it up, the kit imports no module.
 */
export function ColorSwatchRadio({
  name,
  color,
  label,
  checked,
  onSelect,
  size,
}: {
  readonly name: string
  readonly color: string
  readonly label: string
  readonly checked: boolean
  readonly onSelect: () => void
  readonly size: 'md' | 'sm'
}): ReactNode {
  return (
    <label className="cursor-pointer">
      <Radio look="hidden" name={name} value={color} checked={checked} onChange={onSelect} />
      <span
        aria-hidden="true"
        className={classes(
          SWATCH[size],
          checked && 'ring-foreground scale-110 ring-2 ring-offset-2'
        )}
        style={{ backgroundColor: color }}
      />
      <span className="sr-only">{label}</span>
    </label>
  )
}
