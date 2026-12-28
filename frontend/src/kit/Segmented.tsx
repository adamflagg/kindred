import type { LucideIcon } from 'lucide-react'

import { formatCount } from '../utils/numberFormat'
import {
  KIT_SEG_BUTTON,
  KIT_SEG_BUTTON_ICON,
  KIT_SEG_COUNT,
  KIT_SEG_FLAG,
  KIT_SEG_FLAG_OFF,
  KIT_SEG_FLAG_ON,
  KIT_SEG_ICON,
  KIT_SEG_OFF,
  KIT_SEG_ON,
  KIT_SEG_PHONE,
  KIT_SEG_WELL,
  KIT_SEG_WELL_WRAP,
} from './tokens'

export interface SegmentedOption<V extends string> {
  readonly value: V
  readonly label: string
  /** Shown inside the choice's own segment ("All 16"); null draws "—", a count nobody knows. */
  readonly count?: number | null
  /** A second, amber count in the segment ("2 to link"); 0 or absent draws nothing. */
  readonly flagged?: { readonly count: number; readonly title: string }
  /** The words behind the choice; on a disabled one, why it is off. */
  readonly title?: string
  /** Off: never reported, and drawn dim unless it is the picked one ("Round" on Session rows). */
  readonly disabled?: boolean
  /** Drawn before the label. The label alone then names the choice, without its count. */
  readonly icon?: LucideIcon
  /** The icon's own colour while the choice is not picked; the picked one takes the fill's ink. */
  readonly iconTone?: string
  /** The icon and its count are the whole choice; the label is only its name (pair it with a `title`). */
  readonly iconOnly?: boolean
  /** A choice of several parts ("Round 1 as posted", then its date and total): the label turns bold. */
  readonly details?: readonly string[]
  /** Becomes the choice's `data-tour`, for a tour that opens it. */
  readonly tour?: string
}

function Choice<V extends string>({
  option,
  on,
}: {
  readonly option: SegmentedOption<V>
  readonly on: boolean
}) {
  const Icon = option.icon
  return (
    <>
      {Icon && <Icon className={on ? KIT_SEG_ICON : `${KIT_SEG_ICON} ${option.iconTone ?? ''}`} />}
      {option.iconOnly ? null : option.details ? (
        <b className="font-semibold">{option.label}</b>
      ) : (
        option.label
      )}
      {option.details?.map((detail) => (
        <span key={detail} className="ml-1.5 tabular-nums">
          {detail}
        </span>
      ))}
      {option.count !== undefined && (
        <>
          {' '}
          <span className={option.iconOnly ? 'tabular-nums' : KIT_SEG_COUNT}>
            {formatCount(option.count)}
          </span>
        </>
      )}
    </>
  )
}

/**
 * The segmented switcher (design-language §18; kit CF.seg): every single-choice view filter. A grey
 * 26px well, the picked choice filled with primary, each count inside its own segment. A count-bearing
 * lens strip is the Requests pipeline's alone.
 */
export function Segmented<V extends string>({
  label,
  labelledBy,
  value,
  options,
  onChange,
  wrap = false,
  className,
}: {
  /** The group's name, for tests and the title-less reader ("Grouping", "Show"). */
  readonly label: string
  /** The id of a caption already on the page; it names the group in place of `label`. */
  readonly labelledBy?: string
  /** The picked choice; null while nothing is picked. */
  readonly value: V | null
  readonly options: ReadonlyArray<SegmentedOption<V>>
  /** Told of every click, the picked choice's own too, so a page can let staff take a pick back. */
  readonly onChange: (value: V) => void
  /** The choices may take a second row (a narrow panel, or as many choices as the data has). */
  readonly wrap?: boolean
  readonly className?: string
}) {
  const well = wrap ? KIT_SEG_WELL_WRAP : `${KIT_SEG_WELL} ${KIT_SEG_PHONE}`
  return (
    <div
      role="group"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      className={className ? `${well} ${className}` : well}
    >
      {options.map((option) => {
        const on = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            aria-label={option.icon ? option.label : undefined}
            title={option.title}
            data-tour={option.tour}
            disabled={option.disabled ?? false}
            className={`${option.iconOnly ? KIT_SEG_BUTTON_ICON : KIT_SEG_BUTTON} ${on ? KIT_SEG_ON : KIT_SEG_OFF} ${option.disabled ? (on ? 'disabled:cursor-not-allowed' : 'opacity-45 disabled:cursor-not-allowed') : ''}`}
            onClick={() => onChange(option.value)}
          >
            <Choice option={option} on={on} />
            {option.flagged !== undefined && option.flagged.count > 0 && (
              <span
                title={option.flagged.title}
                className={`${KIT_SEG_FLAG} ${on ? KIT_SEG_FLAG_ON : KIT_SEG_FLAG_OFF}`}
              >
                {option.flagged.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
