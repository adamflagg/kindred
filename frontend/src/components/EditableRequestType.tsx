import { Fragment, useState, useRef, memo } from 'react'
import { PopPickerBox, PopPickerButton, PopPickerPanel, PopPickerRow } from '../kit/PopPicker'
import { useClickOutside } from '../hooks/useClickOutside'
import { NightlyDeclineLine, type RequestPair } from './NightlyDeclineLine'
import { REQUEST_TYPE_OPTIONS, requestTypeLabel } from '../utils/requestTypeLabel'

interface EditableRequestTypeProps {
  value: string
  onChange: (newType: string) => void
  disabled?: boolean
  /** The two campers, so the open list can say what the nightly sync will do to a Bunk With of theirs. */
  pair?: RequestPair
}

// Memoized component - only re-renders when a prop changes
const EditableRequestType = memo(
  function EditableRequestType({ value, onChange, disabled, pair }: EditableRequestTypeProps) {
    const [isOpen, setIsOpen] = useState(false)
    const dropdownRef = useRef<HTMLDivElement>(null)

    // Close dropdown when clicking outside
    useClickOutside(dropdownRef, () => setIsOpen(false), isOpen)

    const label = requestTypeLabel(value)

    const handleSelect = (newType: string) => {
      if (newType !== value) {
        onChange(newType)
      }
      setIsOpen(false)
    }

    return (
      <PopPickerBox look="inline" ref={dropdownRef}>
        <PopPickerButton
          look="inline"
          onClick={() => !disabled && setIsOpen(!isOpen)}
          disabled={disabled}
        >
          {label}
        </PopPickerButton>

        {isOpen && (
          <PopPickerPanel look="inline">
            {REQUEST_TYPE_OPTIONS.map((type) => (
              <Fragment key={type.value}>
                <PopPickerRow
                  look="inline"
                  onClick={() => handleSelect(type.value)}
                  picked={value === type.value}
                >
                  {type.label}
                </PopPickerRow>
                {pair && (
                  <NightlyDeclineLine
                    {...pair}
                    requestType={type.value}
                    small
                    className="px-3 pb-2"
                  />
                )}
              </Fragment>
            ))}
          </PopPickerPanel>
        )}
      </PopPickerBox>
    )
  },
  (prevProps, nextProps) => {
    // onChange too: an older one checks the edit against the requests as they were back then
    return (
      prevProps.value === nextProps.value &&
      prevProps.disabled === nextProps.disabled &&
      prevProps.pair?.requesterId === nextProps.pair?.requesterId &&
      prevProps.pair?.requesteeId === nextProps.pair?.requesteeId &&
      prevProps.pair?.sessionId === nextProps.pair?.sessionId &&
      prevProps.pair?.year === nextProps.pair?.year &&
      prevProps.onChange === nextProps.onChange
    )
  }
)

export default EditableRequestType
