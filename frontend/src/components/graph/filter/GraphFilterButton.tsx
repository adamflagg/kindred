import { forwardRef } from 'react'
import { Filter } from 'lucide-react'
import clsx from 'clsx'
import { Chip } from '../../../kit/Chip'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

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
          'relative min-w-[44px]',
          isActive || open ? BUTTON_LOOK.graphFilterOn : BUTTON_LOOK.graphFilterOff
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
