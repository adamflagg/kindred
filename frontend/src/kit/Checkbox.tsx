import type { InputHTMLAttributes, ReactNode, Ref } from 'react'

/**
 * Native checkbox and radio boxes. PROVISIONAL (kit capture 09a): every look is today's class string,
 * copied exactly (including missing `dark:` partners); C2 merges near-duplicates. A look holds the
 * box's FACE (its own size included); `className` is PLACEMENT ONLY (margins, `align-*`), appended
 * after the look.
 */

export type CheckboxLook =
  | 'native'
  | 'accent'
  | 'accentSm'
  | 'accentMd'
  | 'accent13'
  | 'kitCheck'
  | 'rounded'
  | 'roundedLocked'
  | 'roundedGray'
  | 'graphTree'
  | 'graphLeaf'
  | 'geoLayer'
  | 'amber'
  | 'process'
  | 'lodge'

export type RadioLook = 'native' | 'scenario' | 'hidden' | 'accent'

/** `native` has no entry: it renders no class attribute at all. */
const CHECKBOX_LOOKS: Readonly<Record<Exclude<CheckboxLook, 'native'>, string>> = {
  accent: 'accent-primary',
  accentSm: 'accent-primary h-3.5 w-3.5 rounded',
  accentMd: 'accent-primary h-4 w-4 rounded',
  accent13: 'accent-primary h-[13px] w-[13px]',
  kitCheck:
    'accent-primary size-[13px] cursor-pointer align-middle disabled:cursor-not-allowed disabled:opacity-50',
  rounded: 'rounded',
  roundedLocked: 'rounded cursor-not-allowed',
  roundedGray: 'rounded border-gray-300',
  graphTree: 'text-primary focus:ring-ring h-4 w-4 rounded',
  graphLeaf: 'text-primary h-3.5 w-3.5 rounded',
  geoLayer: 'text-primary focus:ring-primary h-4 w-4 rounded border-gray-300',
  amber: 'rounded border-amber-400 text-amber-600 focus:ring-amber-500',
  process:
    'border-border text-primary focus:ring-primary/30 h-4 w-4 rounded focus:ring-offset-0 disabled:opacity-50',
  // `.checkbox-lodge` stays in index.css (a plain class word here, so the CSS order is unchanged).
  lodge: 'checkbox-lodge',
}

const RADIO_LOOKS: Readonly<Record<Exclude<RadioLook, 'native'>, string>> = {
  scenario: 'text-primary focus:ring-primary h-4 w-4 focus:ring-2',
  // KEPT (kindred#2379): `sr-only` hides the browser radio on purpose; the label around it is the control.
  hidden: 'sr-only',
  accent: 'accent-primary',
}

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
  look = 'native',
  changed,
  className,
  ref,
  ...rest
}: BoxProps & { readonly look?: CheckboxLook; readonly changed?: boolean }): ReactNode {
  return (
    <input
      type="checkbox"
      {...rest}
      className={classes(look !== 'native' && CHECKBOX_LOOKS[look], className, changed && CHANGED)}
      ref={ref}
    />
  )
}

export function Radio({
  look = 'native',
  className,
  ref,
  ...rest
}: BoxProps & { readonly look?: RadioLook }): ReactNode {
  return (
    <input
      type="radio"
      {...rest}
      className={classes(look !== 'native' && RADIO_LOOKS[look], className)}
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
