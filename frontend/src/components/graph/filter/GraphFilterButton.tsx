import { forwardRef } from 'react'
import { Filter } from 'lucide-react'
import clsx from 'clsx'
import { Chip } from '../../../kit/Chip'

interface GraphFilterButtonProps {
  count: number
  open: boolean
  onToggle: () => void
  /** Button label text (defaults to 'Filter'). */
  label?: string
}

const GraphFilterButton = forwardRef<HTMLButtonElement, GraphFilterButtonProps>(
  function GraphFilterButton({ count, open, onToggle, label = 'Filter' }, ref) {
    const isActive = count > 0
    return (
      <button
        ref={ref}
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`${label}${isActive ? ` (${count} active)` : ''}`}
        className={clsx(
          'relative flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-sm font-medium transition-colors sm:px-3 sm:py-2',
          isActive || open ? 'bg-primary text-primary-foreground' : 'bg-muted hover:bg-muted/80'
        )}
      >
        <Filter className="h-4 w-4" />
        <span className="hidden sm:inline">{label}</span>
        {isActive && (
          <Chip
            shape="full-1x0-xs-b+f+h-5+justify-center+min-w-20"
            tone="background.foreground.nodark"
            className="ml-0.5"
          >
            {count}
          </Chip>
        )}
      </button>
    )
  }
)

export default GraphFilterButton
