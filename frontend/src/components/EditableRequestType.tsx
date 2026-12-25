import { useState, useRef, memo } from 'react'
import { PopPickerBox, PopPickerButton, PopPickerPanel, PopPickerRow } from '../kit/PopPicker'
import { useClickOutside } from '../hooks/useClickOutside'
import { REQUEST_TYPE_OPTIONS, requestTypeLabel } from '../utils/requestTypeLabel'

interface EditableRequestTypeProps {
  value: string
  onChange: (newType: string) => void
  disabled?: boolean
}

// Memoized component - only re-renders when value or disabled changes
const EditableRequestType = memo(
  function EditableRequestType({ value, onChange, disabled }: EditableRequestTypeProps) {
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
              <PopPickerRow
                key={type.value}
                look="inline"
                onClick={() => handleSelect(type.value)}
                picked={value === type.value}
              >
                {type.label}
              </PopPickerRow>
            ))}
          </PopPickerPanel>
        )}
      </PopPickerBox>
    )
  },
  (prevProps, nextProps) => {
    // Custom comparison - only re-render if value or disabled changes
    return prevProps.value === nextProps.value && prevProps.disabled === nextProps.disabled
  }
)

export default EditableRequestType
