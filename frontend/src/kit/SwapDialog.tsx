import { X } from 'lucide-react'
import { Fragment, useState, type ReactElement } from 'react'

import { BUTTON_LOOK } from './buttonLooks'
import { Radio } from './Checkbox'
import { DialogFrame } from './DialogFrame'
import { StateLine } from './States'

/** One space the source can trade with. */
export interface SwapChoice {
  id: string
  name: string
  /** Who is in it, in the board's own words: "10 campers", "2 families · sleeps 8". */
  headcount: string
  /** The part of camp it is in. Choices that share one stand together under it. */
  group?: string
}

export interface SwapDialogProps {
  /** The space the swap starts from: "Swap <sourceName> with…". */
  sourceName: string
  /** Already filtered and in order; the board decides both. */
  choices: readonly SwapChoice[]
  /** Said in place of the list when there is nothing to pick. */
  emptyText: string
  /** The list can outgrow the window (a weekend board's), so it scrolls between the title and the buttons. */
  long?: boolean
  onCancel: () => void
  onConfirm: (id: string) => void
}

/** Pick one space for another to trade places with. Holds the pick and nothing else: the board does the swap. */
export function SwapDialog({
  sourceName,
  choices,
  emptyText,
  long = false,
  onCancel,
  onConfirm,
}: SwapDialogProps): ReactElement {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // Read through the list, so a pick that has left it cannot be confirmed.
  const selected = choices.find((choice) => choice.id === selectedId)

  return (
    <DialogFrame
      variant="swap"
      onScrimClick={onCancel}
      role="dialog"
      aria-modal
      aria-labelledby="bunk-swap-title"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 id="bunk-swap-title" className="text-base font-semibold">
          Swap {sourceName} with…
        </h2>
        <button
          type="button"
          onClick={onCancel}
          className={BUTTON_LOOK.lodgeGhostIconXs}
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {choices.length === 0 ? (
        <StateLine tone="mutedSm" className="py-6 text-center">
          {emptyText}
        </StateLine>
      ) : (
        <div
          role="radiogroup"
          className={long ? 'max-h-[60vh] space-y-1 overflow-y-auto' : 'space-y-1'}
        >
          {choices.map((choice, index) => {
            const isSelected = choice.id === selectedId
            const heading = choice.group !== choices[index - 1]?.group ? choice.group : undefined
            return (
              <Fragment key={choice.id}>
                {heading !== undefined && (
                  <div className="text-muted-foreground px-3 pt-3 text-[11px] font-bold tracking-wider uppercase first:pt-0">
                    {heading}
                  </div>
                )}
                <label
                  className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 transition-colors ${
                    isSelected ? 'bg-primary/10' : 'hover:bg-muted/50'
                  }`}
                >
                  <Radio
                    name="bunk-swap-target"
                    value={choice.id}
                    checked={isSelected}
                    onChange={() => setSelectedId(choice.id)}
                  />
                  <span className="font-medium">{choice.name}</span>
                  <span className="text-muted-foreground text-sm">· {choice.headcount}</span>
                </label>
              </Fragment>
            )
          })}
        </div>
      )}

      <div className="mt-4 flex justify-between">
        <button type="button" onClick={onCancel} className={BUTTON_LOOK.plainOutlineSm}>
          Cancel
        </button>
        <button
          type="button"
          onClick={() => selected && onConfirm(selected.id)}
          disabled={!selected}
          className={BUTTON_LOOK.solidMdShadow}
        >
          Confirm swap
        </button>
      </div>
    </DialogFrame>
  )
}
