import { useState } from 'react'
import { FoldSection } from '../../kit/CardSurface'
import { type ConfigSection, type ConfigWithMetadata } from '../../hooks/useSolverConfig'
import { formatSetting, SETTING_MEANINGS, standardChip } from '../../utils/settingStandard'
import { Chip } from '../../kit/Chip'
import { DarkTipCard, HelpMarkTip, HoverTip, TipCard } from '../../kit/HoverTip'
import { COMPONENT_MAP, inferComponentType, RangeBar, TextInput, Info } from './ConfigInputs'

export interface SectionCardProps {
  section: ConfigSection
  editedValues: Record<string, string>
  onValueChange: (key: string, value: string) => void
  defaultExpanded?: boolean
}

export function SectionCard({
  section,
  editedValues,
  onValueChange,
  defaultExpanded = true,
}: SectionCardProps) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded)

  const renderConfigRow = (item: ConfigWithMetadata) => {
    const fullKey = [item.category, item.subcategory, item.config_key].filter(Boolean).join('.')
    const editedValue = editedValues[fullKey]
    if (item.value !== null && typeof item.value === 'object') {
      console.warn(`Config row ${fullKey} has object-typed value; not rendering`)
      return null
    }
    const currentValue = editedValue ?? String(item.value ?? '')
    const hasChange = editedValue !== undefined && editedValue !== String(item.value)
    const numericValue = parseFloat(currentValue)

    // Use metadata component_type or infer from value
    let componentType = item.metadata?.['component_type']
    componentType ??= inferComponentType(item.value, item.config_key)

    // Merge component_config with metadata min/max
    const raw = item.metadata?.['component_config']
    const baseConfig =
      raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    const componentConfig: Record<string, unknown> = {
      ...baseConfig,
      label: item.metadata?.friendly_name ?? item.config_key,
      ...(item.metadata?.['min_value'] != null ? { min: item.metadata['min_value'] } : {}),
      ...(item.metadata?.['max_value'] != null ? { max: item.metadata['max_value'] } : {}),
    }
    const Component = COMPONENT_MAP[componentType as string] ?? TextInput

    // The chip, the bar and the "?" tip: only where the number does something Kindred can explain,
    // and only against a stored standard.
    const meaning = SETTING_MEANINGS[fullKey]
    const standard = item.metadata?.['default_value']
    const against =
      meaning && typeof standard === 'number' && !isNaN(numericValue)
        ? { ...meaning, standard, chip: standardChip(numericValue, standard) }
        : null

    return (
      <div
        key={item.id}
        className="hover:bg-muted/20 dark:hover:bg-muted/10 px-4 py-3.5 transition-colors"
      >
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start sm:gap-4">
          {/* Left side: Label and description */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-foreground text-base font-medium">
                {item.metadata?.friendly_name ?? item.config_key}
              </span>
              {against && (
                <Chip shape="pill" tone={against.chip.tone}>
                  {against.chip.label}
                </Chip>
              )}
              {/* Existing tooltip */}
              {item.metadata?.tooltip && (
                <HoverTip content={<TipCard>{item.metadata.tooltip}</TipCard>}>
                  <Info className="text-muted-foreground h-4 w-4 flex-shrink-0 cursor-help" />
                </HoverTip>
              )}
            </div>
            {item.description && (
              <p className="text-muted-foreground mt-1 line-clamp-2 text-sm leading-relaxed">
                {item.description}
              </p>
            )}
            {against && (
              <div className="mt-2 max-w-[200px]">
                <RangeBar
                  value={numericValue}
                  min={Number(componentConfig['min'] ?? 0)}
                  max={Number(componentConfig['max'] ?? 100)}
                />
              </div>
            )}
          </div>

          {/* Right side: Input and scale tooltip */}
          <div className="flex flex-shrink-0 items-center gap-2">
            <Component
              value={currentValue}
              onChange={(value: string) => onValueChange(fullKey, value)}
              config={componentConfig}
            />
            {against && (
              <HelpMarkTip
                content={
                  <DarkTipCard
                    title={`Standard: ${formatSetting(against.standard)}${against.unit}`}
                    body="This is the value Kindred comes with."
                    footer={against.explain(numericValue)}
                  />
                }
              />
            )}
            {hasChange && (
              <div
                className="h-2 w-2 flex-shrink-0 rounded-full bg-amber-500"
                title="Unsaved change"
              />
            )}
          </div>
        </div>
      </div>
    )
  }

  // Filter out object-typed configs so the count badge and empty-section guard are accurate.
  const displayedConfigs = section.configs.filter(
    (c) => c.value === null || typeof c.value !== 'object'
  )

  if (displayedConfigs.length === 0) {
    return null
  }

  return (
    <FoldSection
      title={section.title}
      description={section.description}
      count={displayedConfigs.length}
      open={isExpanded}
      onToggle={() => setIsExpanded(!isExpanded)}
    >
      {section.configs.map((config) => renderConfigRow(config))}
    </FoldSection>
  )
}
