import { AlertCircle, MapPin } from 'lucide-react'
import { AlertFold, AlertFoldDone } from '../../../kit/CardSurface'
import { Spinner } from '../../../kit/States'
import type { GapItem } from '../../../services/geoService'
import { KIT_LINK_SM } from '../../../kit/tokens'

export interface AddCoordsPanelProps {
  gaps: GapItem[]
  onAdd: (name: string) => void
  onBatchResolve: () => void
  isBatchResolving: boolean
  isOpen: boolean
  onToggle: () => void
}

export function AddCoordsPanel({
  gaps,
  onAdd,
  onBatchResolve,
  isBatchResolving,
  isOpen,
  onToggle,
}: AddCoordsPanelProps) {
  if (gaps.length === 0) {
    return <AlertFoldDone testId="section-add-coords">All coordinates added</AlertFoldDone>
  }

  return (
    <AlertFold
      tone="amber"
      icon={AlertCircle}
      title="Add Coordinates"
      count={gaps.length}
      open={isOpen}
      onToggle={onToggle}
      testId="section-add-coords"
      action={
        <button
          onClick={onBatchResolve}
          disabled={isBatchResolving}
          className={`${KIT_LINK_SM} ml-auto inline-flex items-center gap-1 disabled:cursor-not-allowed disabled:opacity-45`}
        >
          {isBatchResolving ? (
            <>
              <Spinner size="3" />
              Resolving...
            </>
          ) : (
            <>
              <MapPin className="h-3 w-3" />
              Auto-fill All
            </>
          )}
        </button>
      }
    >
      {gaps.map((item) => (
        <div
          key={item.name}
          className="hover:bg-muted/50 flex items-center gap-2 px-3 py-2 transition-colors"
        >
          <span data-testid="gap-name" className="text-foreground min-w-0 flex-1 truncate text-sm">
            {item.name}
          </span>
          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{item.count}</span>
          <button onClick={() => onAdd(item.name)} className={`${KIT_LINK_SM} shrink-0`}>
            Add
          </button>
        </div>
      ))}
    </AlertFold>
  )
}
