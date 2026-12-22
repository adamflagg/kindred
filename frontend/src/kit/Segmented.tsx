import {
  KIT_SEG_BUTTON,
  KIT_SEG_COUNT,
  KIT_SEG_FLAG,
  KIT_SEG_FLAG_OFF,
  KIT_SEG_FLAG_ON,
  KIT_SEG_OFF,
  KIT_SEG_ON,
  KIT_SEG_WELL,
} from './tokens'

export interface SegmentedOption<V extends string> {
  readonly value: V
  readonly label: string
  /** Shown inside the choice's own segment ("All 16"). */
  readonly count?: number
  /** A second, amber count in the segment ("2 to link"); 0 or absent draws nothing. */
  readonly flagged?: { readonly count: number; readonly title: string }
  /** The words behind the choice; on a disabled one, why it is off. */
  readonly title?: string
  /** Off: drawn dim, never reported ("Round" on Session rows). */
  readonly disabled?: boolean
}

/**
 * The segmented switcher (design-language §18; kit CF.seg): every single-choice view filter. A grey
 * 26px well, the picked choice filled with primary, each count inside its own segment. A count-bearing
 * lens strip is the Requests pipeline's alone.
 */
export function Segmented<V extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  /** The group's name, for tests and the title-less reader ("Grouping", "Show"). */
  readonly label: string
  readonly value: V
  readonly options: ReadonlyArray<SegmentedOption<V>>
  readonly onChange: (value: V) => void
  readonly className?: string
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={className ? `${KIT_SEG_WELL} ${className}` : KIT_SEG_WELL}
    >
      {options.map((option) => {
        const on = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            title={option.title}
            disabled={option.disabled ?? false}
            className={`${KIT_SEG_BUTTON} ${on ? KIT_SEG_ON : KIT_SEG_OFF} ${option.disabled ? 'cursor-not-allowed opacity-45' : ''}`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
            {option.count !== undefined && (
              <>
                {' '}
                <span className={KIT_SEG_COUNT}>{option.count}</span>
              </>
            )}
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
