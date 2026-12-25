import { useState, useRef, memo } from 'react'
import { PopPickerBox, PopPickerButton, PopPickerPanel, PopPickerRow } from '../kit/PopPicker'
import { useClickOutside } from '../hooks/useClickOutside'

interface EditableRequestTypeProps {
  value: string
  onChange: (newType: string) => void
  disabled?: boolean
}

const requestTypes = [
  { value: 'bunk_with', label: 'Bunk With' },
  { value: 'not_bunk_with', label: 'Not Bunk With' },
  { value: 'age_preference', label: 'Age Preference' },
]

// Memoized component - only re-renders when a prop changes
const EditableRequestType = memo(
  function EditableRequestType({ value, onChange, disabled }: EditableRequestTypeProps) {
    const [isOpen, setIsOpen] = useState(false)
    const dropdownRef = useRef<HTMLDivElement>(null)

    // Close dropdown when clicking outside
    useClickOutside(dropdownRef, () => setIsOpen(false), isOpen)

    const currentType = requestTypes.find((t) => t.value === value)
    const label = currentType?.label ?? value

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
            {requestTypes.map((type) => (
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
    // onChange too: an older one checks the edit against the requests as they were back then
    return (
      prevProps.value === nextProps.value &&
      prevProps.disabled === nextProps.disabled &&
      prevProps.onChange === nextProps.onChange
    )
  }
)

export default EditableRequestType
