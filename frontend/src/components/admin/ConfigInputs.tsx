import { useState } from 'react'
import { Clock, CheckCircle, XCircle, Info } from 'lucide-react'
import { Spinner } from '../../kit/States'
import { NativeSelect } from '../../kit/NativeSelect'
import { DarkTipCard, HelpMarkTip } from '../../kit/HoverTip'
import { type SyncStatus } from '../../hooks/useSyncStatusAPI'
import { type ScaleType, SCALE_DEFINITIONS, getImpactLevel } from '../../utils/scaleContext'

// ============ INPUT COMPONENTS ============

export interface ToggleSwitchProps {
  value: boolean | string | number
  onChange: (value: string) => void
  disabled?: boolean
}

export function ToggleSwitch({ value, onChange, disabled = false }: ToggleSwitchProps) {
  const isChecked = value === true || value === '1' || value === 'true' || value === 1

  return (
    <button
      onClick={() => !disabled && onChange(isChecked ? '0' : '1')}
      disabled={disabled}
      className={`focus:ring-forest-500 dark:focus:ring-offset-card relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:ring-2 focus:ring-offset-2 focus:outline-none ${
        isChecked ? 'bg-forest-600 dark:bg-forest-500' : 'bg-stone-300 dark:bg-stone-600'
      } ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
      role="switch"
      aria-checked={isChecked}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
          isChecked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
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
  const numValue = typeof value === 'string' ? parseFloat(value) || min : value

  // Use local state during dragging for smooth interaction
  const [localValue, setLocalValue] = useState<number | null>(null)
  const displayValue = localValue ?? numValue

  return (
    <div className="flex w-36 items-center gap-3 sm:w-48">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={displayValue}
        onChange={(e) => setLocalValue(parseFloat(e.target.value))}
        onMouseUp={() => {
          if (localValue !== null) {
            onChange(String(localValue))
            setLocalValue(null)
          }
        }}
        onTouchEnd={() => {
          if (localValue !== null) {
            onChange(String(localValue))
            setLocalValue(null)
          }
        }}
        className="accent-forest-600 dark:accent-forest-400 h-2 flex-1 cursor-pointer appearance-none rounded-full bg-stone-200 dark:bg-stone-700"
      />
      <span className="text-muted-foreground w-14 text-right font-mono text-xs tabular-nums sm:w-16 sm:text-sm">
        {precision > 0 ? displayValue.toFixed(precision) : displayValue}
        {suffix}
      </span>
    </div>
  )
}

export interface NumberInputProps {
  value: string | number
  onChange: (value: string) => void
  config?: { min?: number; max?: number; step?: number; suffix?: string }
}

export function NumberInput({ value, onChange, config = {} }: NumberInputProps) {
  const { min, max, step = 1, suffix = '' } = config

  return (
    <div className="flex items-center gap-2">
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="border-border bg-background text-foreground focus:border-forest-500 focus:ring-forest-500 w-20 rounded-lg border px-2 py-1.5 text-center font-mono text-sm focus:ring-1 focus:outline-none"
      />
      {suffix && <span className="text-muted-foreground text-sm">{suffix}</span>}
    </div>
  )
}

export interface SelectInputProps {
  value: string
  onChange: (value: string) => void
  config?: {
    placeholder?: string
    options?: Array<{ value: string; label: string }>
  }
}

export function SelectInput({ value, onChange, config = {} }: SelectInputProps) {
  const { placeholder = 'Select...', options = [] } = config

  return (
    <NativeSelect look="configInput" value={value} onChange={(e) => onChange(e.target.value)}>
      {placeholder && <option value="">{placeholder}</option>}
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </NativeSelect>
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
      className="border-border bg-background text-foreground focus:border-forest-500 focus:ring-forest-500 w-24 rounded-lg border px-3 py-1.5 font-mono text-sm focus:ring-1 focus:outline-none"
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
      return <Spinner size="4" tone="sky" />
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

// ============ SCALE CONTEXT UI COMPONENTS ============

export interface ImpactBadgeProps {
  scaleType: ScaleType
  value: number
  metadata?: Record<string, unknown> | null
}

export function ImpactBadge({ scaleType, value, metadata }: ImpactBadgeProps) {
  const level = getImpactLevel(scaleType, value, metadata)
  if (!level) return null

  return (
    <span
      className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold tracking-wide uppercase ${level.color} ${level.bgColor}`}
    >
      {level.label}
    </span>
  )
}

export interface ScaleContextBarProps {
  scaleType: ScaleType
  value: number
  metadata?: Record<string, unknown> | null
}

export function ScaleContextBar({ scaleType, value, metadata }: ScaleContextBarProps) {
  const scale = SCALE_DEFINITIONS[scaleType]
  if (scaleType === 'unknown') return null

  const rawMin = metadata?.['min_value']
  const rawMax = metadata?.['max_value']
  const minValue = typeof rawMin === 'number' ? rawMin : scale.min
  const maxValue = typeof rawMax === 'number' ? rawMax : scale.max

  const normalizedValue = (value - minValue) / (maxValue - minValue)
  const position = Math.max(0, Math.min(100, normalizedValue * 100))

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

// ============ TOOLTIP COMPONENTS ============

export interface ScaleTooltipProps {
  scaleType: ScaleType
  value: number
  metadata?: Record<string, unknown> | null
}

export function ScaleTooltip({ scaleType, value, metadata }: ScaleTooltipProps) {
  const scale = SCALE_DEFINITIONS[scaleType]

  if (scaleType === 'unknown') return null

  const rawMin = metadata?.['min_value']
  const rawMax = metadata?.['max_value']
  const minValue = typeof rawMin === 'number' ? rawMin : scale.min
  const maxValue = typeof rawMax === 'number' ? rawMax : scale.max
  const impactText = scale.impactExplainer(value, minValue, maxValue)

  return (
    <HelpMarkTip
      deps={[scale, scaleType]}
      content={
        <DarkTipCard
          title={`${scale.type.charAt(0).toUpperCase() + scale.type.slice(1)} Scale`}
          body={scale.description}
          footer={impactText}
        />
      }
    />
  )
}

// Re-export Info icon for tooltip trigger usage
export { Info }
