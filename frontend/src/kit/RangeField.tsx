import type { ReactNode } from 'react'

/**
 * A range slider with its readout (C1 capture, provisional): today's Manage config slider, exactly. The caller keeps
 * its drag-local state and decides what a commit means (one can come with nothing moved: any key let go, a blur); this draws the track and the readout.
 */
export function RangeField({
  value,
  min,
  max,
  step,
  readout,
  onInput,
  onCommit,
}: {
  readonly value: number
  readonly min: number
  readonly max: number
  readonly step: number
  readonly readout: ReactNode
  readonly onInput: (value: number) => void
  readonly onCommit: () => void
}) {
  return (
    <div className="flex w-36 items-center gap-3 sm:w-48">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onInput(parseFloat(e.target.value))}
        onMouseUp={onCommit}
        onTouchEnd={onCommit}
        onKeyUp={onCommit}
        // The key can still be down when focus moves on, and its keyup then goes elsewhere.
        onBlur={onCommit}
        className="accent-forest-600 dark:accent-forest-400 h-2 flex-1 cursor-pointer appearance-none rounded-full bg-stone-200 dark:bg-stone-700"
      />
      <span className="text-muted-foreground w-14 text-right font-mono text-xs tabular-nums sm:w-16 sm:text-sm">
        {readout}
      </span>
    </div>
  )
}
