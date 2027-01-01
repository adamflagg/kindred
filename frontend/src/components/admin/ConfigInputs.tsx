import { useState } from 'react'
import { Clock, CheckCircle, XCircle, Info } from 'lucide-react'
import { Spinner, StateLine } from '../../kit/States'
import { Picker } from '../../kit/Picker'
import { Toggle } from '../../kit/Toggle'
import { RangeField } from '../../kit/RangeField'
import { type SyncStatus } from '../../hooks/useSyncStatusAPI'
import { KIT_FIELD } from '../../kit/tokens'
import { rangeProblem, type SettingRange } from '../../utils/settingRange'

// ============ INPUT COMPONENTS ============

export interface ToggleSwitchProps {
  value: boolean | string | number
  onChange: (value: string) => void
  disabled?: boolean
}

export function ToggleSwitch({ value, onChange, disabled = false }: ToggleSwitchProps) {
  const isChecked = value === true || value === '1' || value === 'true' || value === 1

  return (
    <Toggle
      checked={isChecked}
      onToggle={() => onChange(isChecked ? '0' : '1')}
      disabled={disabled}
    />
  )
}

export interface SliderProps {
  value: string | number
  onChange: (value: string) => void
  config?: {
    min?: number
    max?: number
    step?: number
    suffix?: string
    precision?: number
  }
}

export function Slider({ value, onChange, config = {} }: SliderProps) {
  const { min = 0, max = 100, step = 1, suffix = '', precision = 0 } = config
  const parsed = typeof value === 'string' ? parseFloat(value) : value
  const numValue = Number.isNaN(parsed) ? min : parsed

  // Use local state while it moves (dragged, or an arrow key held) for smooth interaction
  const [localValue, setLocalValue] = useState<number | null>(null)
  const displayValue = localValue ?? numValue

  const commit = () => {
    if (localValue !== null) {
      onChange(String(localValue))
      setLocalValue(null)
    }
  }

  return (
    <RangeField
      value={displayValue}
      min={min}
      max={max}
      step={step}
      readout={
        <>
          {precision > 0 ? displayValue.toFixed(precision) : displayValue}
          {suffix}
        </>
      }
      onInput={setLocalValue}
      onCommit={commit}
    />
  )
}

export interface NumberInputProps {
  value: string | number
  onChange: (value: string) => void
  config?: SettingRange & { step?: number; suffix?: string }
}

export function NumberInput({ value, onChange, config = {} }: NumberInputProps) {
  const { min, max, step = 1, suffix = '' } = config
  const problem = rangeProblem(value, config)

  return (
    <div className={`flex items-center gap-2 ${problem ? 'flex-wrap justify-end' : ''}`.trim()}>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${KIT_FIELD} w-20 text-center tabular-nums`}
      />
      {suffix && <span className="text-muted-foreground text-sm">{suffix}</span>}
      {problem && (
        <StateLine tone="error" small className="basis-full text-right">
          {problem}
        </StateLine>
      )}
    </div>
  )
}

export interface SelectInputProps {
  value: string
  onChange: (value: string) => void
  config?: {
    /** The setting's own name, which stands beside it. */
    label?: string
    placeholder?: string
    options?: Array<{ value: string; label: string }>
  }
}

export function SelectInput({ value, onChange, config = {} }: SelectInputProps) {
  const { label = 'Setting', placeholder = 'Select...', options = [] } = config

  return (
    <Picker
      label={label}
      size="field"
      value={value}
      options={placeholder ? [{ value: '', label: placeholder }, ...options] : options}
      // The value it already has is no change to save
      onChange={(next) => {
        if (next !== value) onChange(next)
      }}
    />
  )
}

export interface TextInputProps {
  value: string
  onChange: (value: string) => void
  config?: { placeholder?: string }
}

export function TextInput({ value, onChange, config = {} }: TextInputProps) {
  const { placeholder = '' } = config

  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`${KIT_FIELD} w-24`}
    />
  )
}

// ============ COMPONENT MAP & INFERENCE ============

/**
 * Infer component type from value when metadata is missing
 */
// eslint-disable-next-line react-refresh/only-export-components -- Utility function for config type inference
export function inferComponentType(value: unknown, configKey: string): string {
  const strValue = String(value)

  // Boolean-like values
  if (strValue === 'true' || strValue === 'false' || strValue === '0' || strValue === '1') {
    if (
      configKey.includes('enabled') ||
      configKey.includes('enable') ||
      configKey.includes('prevent') ||
      configKey.includes('prefer') ||
      configKey.includes('require') ||
      configKey.includes('ignore') ||
      configKey.includes('use_') ||
      configKey.includes('include') ||
      configKey.includes('flag') ||
      configKey.includes('auto_')
    ) {
      return 'toggle'
    }
  }

  // Numeric values - use number input for precision
  const numValue = parseFloat(strValue)
  if (!isNaN(numValue)) {
    return 'number'
  }

  return 'text'
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Config constant for component registry
export const COMPONENT_MAP: Record<string, React.FC<any>> = {
  toggle: ToggleSwitch,
  slider: Slider,
  number: NumberInput,
  select: SelectInput,
  text: TextInput,
}

// ============ STATUS & UTILITY COMPONENTS ============

export function StatusIcon({ status }: { status: SyncStatus['status'] | 'pending' }) {
  switch (status) {
    case 'running':
      return <Spinner size="4" tone="primary" />
    case 'pending':
      return <Clock className="h-4 w-4 text-amber-600" />
    case 'success':
      return <CheckCircle className="h-4 w-4 text-emerald-600" />
    case 'failed':
      return <XCircle className="h-4 w-4 text-red-600" />
    default:
      return <div className="h-4 w-4 rounded-full bg-stone-200" />
  }
}

// eslint-disable-next-line react-refresh/only-export-components -- Utility function for duration formatting
export function formatDuration(seconds?: number | null): string {
  if (seconds === null || seconds === undefined) return ''
  if (seconds === 0) return '< 1s'
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  return `${minutes}m ${remainingSeconds}s`
}

/** Where the value stands between the setting's lowest and highest. */
export function RangeBar({ value, min, max }: { value: number; min: number; max: number }) {
  const position = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100))

  return (
    <div className="relative mt-1 h-1.5 w-full overflow-hidden rounded-full bg-stone-200 dark:bg-stone-700">
      <div className="absolute inset-0 bg-gradient-to-r from-sky-300 via-amber-300 to-red-400 opacity-30 dark:from-sky-600 dark:via-amber-500 dark:to-red-500" />
      <div
        className="bg-forest-600 dark:bg-forest-400 absolute top-0 h-full w-1 -translate-x-1/2 transform rounded-full shadow-sm transition-all duration-300"
        style={{ left: `${position}%` }}
      />
    </div>
  )
}

// Re-export Info icon for tooltip trigger usage
export { Info }
