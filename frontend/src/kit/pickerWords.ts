/** One choice; `group` heads a run of choices in the popover (programs under their pool). */
export interface PickerOption<V extends string | number> {
  readonly value: V
  readonly label: string
  readonly group?: string
  /** A pickable heading (bold) or a choice under one (indented), where a group heading is not itself a choice. */
  readonly level?: 'heading' | 'indent'
  /** On a heading: how many choices sit under it (Analytics' session picker, "At Camp 7"). */
  readonly count?: number
  /** In a `held` PickerMulti: the options this one stands for. It is ticked while they all are, and ticks them all. */
  readonly covers?: readonly V[]
  readonly disabled?: boolean
  /** A muted line under this option, not a choice ("Each session compares with its own match in 2026"). */
  readonly note?: string
  /** The full words behind a short label: the button's title when picked, and the option's hover title. */
  readonly title?: string
  /** What it reads in a labelled row of `pinned`, where the row says the rest ("Day 1" for "Early Day 1 · Nov 18"). */
  readonly short?: string
  /** A shade lighter than the rest, and still a choice (a closed season). */
  readonly muted?: boolean
}

/** One row of the choices a picker keeps in view: a choice, or a muted label with its choices side by side. */
export interface PinnedRow<V extends string | number> {
  readonly label?: string
  readonly choices: ReadonlyArray<PickerOption<V>>
}

/** A multi picker names its picks while they fit in this many characters, and counts them past it. */
const MULTI_ROOM = 22

/**
 * What a multi picker's button reads (kit CF.multiLabel): the none words when nothing is picked;
 * the picks' names while they fit; past that, "N {noun}".
 */
export function multiPickerWords<V extends string | number>(
  values: readonly V[],
  options: ReadonlyArray<PickerOption<V>>,
  noun: string,
  none: string
): string {
  if (values.length === 0) return none
  const names = namesOf(values, options)
  if (values.length === 1 || names.length <= MULTI_ROOM) return names
  return `${String(values.length)} ${noun}`
}

export function namesOf<V extends string | number>(
  values: readonly V[],
  options: ReadonlyArray<PickerOption<V>>
): string {
  // In the options' order, so the words never depend on the order staff checked them.
  return options
    .filter((o) => values.includes(o.value))
    .map((o) => o.label)
    .join(', ')
}
