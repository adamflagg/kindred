import { Radio } from './Checkbox'
import { StatusPill } from './Pills'
import { KIT_SMALL } from './tokens'

/** One of a few answers that each need a line of explaining: a radio in a box, all of it clickable. */
export function ChoiceRow({
  name,
  title,
  detail,
  tag,
  checked,
  onPick,
}: {
  /** Shared by the answers to one question. */
  readonly name: string
  readonly title: string
  readonly detail: string
  /** A small chip after the title ("now"). */
  readonly tag?: string | undefined
  readonly checked: boolean
  readonly onPick: () => void
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-[9px] text-[13px] leading-[18px] ${
        checked
          ? 'border-forest-400 bg-forest-50 dark:border-forest-600 dark:bg-forest-900/40'
          : 'border-border hover:border-forest-300 dark:hover:border-forest-700'
      }`}
    >
      <Radio look="accent" name={name} checked={checked} className="mt-[3px]" onChange={onPick} />
      <span>
        <span className="text-foreground flex items-center gap-1.5 font-bold">
          {title}
          {tag && <StatusPill tone="line">{tag}</StatusPill>}
        </span>
        <span className={`${KIT_SMALL} block leading-4`}>{detail}</span>
      </span>
    </label>
  )
}
