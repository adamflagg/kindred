/** Summer › Setup: the settings only Summer uses (#3511). Was Manage › Configuration. */
import { useState, useMemo } from 'react'
import { useLocation, useParams } from 'react-router'
import { PageBand } from '../../kit/PageBand'
import { PageTab, PAGE_TAB_BAR } from '../../kit/PageTab'
import { Save, RotateCcw, Search, TreePine, X } from 'lucide-react'
import { EmptyPanel, ErrorPanel, Spinner, SpinnerRing } from '../../kit/States'
import toast from '../../kit/toast'
import { useSolverConfig, type ConfigSection } from '../../hooks/useSolverConfig'
import { useUpdateSolverConfig, useResetSolverConfig } from '../../hooks/useSolverConfigMutation'
import { SectionCard } from './SectionCard'
import { ToolbarRow } from '../../kit/ToolbarParts'
import { ToolbarSearch } from '../../kit/ToolbarSearch'
import { ScaleGuideSidebar } from './ScaleGuideSidebar'
import { SUMMER_SETUP_PATH, SUMMER_SETUP_TABS } from '../../config/summerSetup'
import { keepSeason } from '../../utils/programUrls'
import { askConfirm } from '../../kit/confirm'
import { BUTTON_LOOK } from '../../kit/buttonLooks'

export function SummerSetupPage() {
  const { tab } = useParams<{ tab?: string }>()
  const { search } = useLocation()
  // A mistyped tab opens the first one rather than an empty page, as on Weekend › Setup.
  const activeTab = SUMMER_SETUP_TABS.find((entry) => entry.id === tab) ?? SUMMER_SETUP_TABS[0]
  const activeCategory = activeTab.category
  const [searchTerm, setSearchTerm] = useState('')
  const [editedValues, setEditedValues] = useState<Record<string, string>>({})

  const { data: solverConfigData, isLoading, error } = useSolverConfig()
  const updateConfig = useUpdateSolverConfig()
  const resetConfig = useResetSolverConfig()

  const sections = useMemo(() => solverConfigData?.sections ?? [], [solverConfigData?.sections])

  // Group configs by business_category, splitting sections as needed
  const categorizedSections = useMemo(() => {
    const result: Record<string, ConfigSection[]> = { solver: [], processing: [] }

    sections.forEach((section) => {
      const configsByCategory: Record<string, typeof section.configs> = {}

      section.configs.forEach((config) => {
        const businessCategory = (config.metadata?.['business_category'] as string) || 'solver'
        configsByCategory[businessCategory] ??= []
        configsByCategory[businessCategory].push(config)
      })

      for (const [category, configs] of Object.entries(configsByCategory)) {
        if (configs.length > 0 && result[category]) {
          result[category].push({
            ...section,
            configs: configs,
          })
        }
      }
    })

    return result
  }, [sections])

  // Filter sections by search term
  const filteredSections = useMemo(() => {
    const categorySections = categorizedSections[activeCategory] ?? []

    if (!searchTerm.trim()) return categorySections

    const term = searchTerm.toLowerCase()
    return categorySections
      .map((section) => ({
        ...section,
        configs: section.configs.filter(
          (config) =>
            (config.metadata?.friendly_name?.toLowerCase().includes(term) ?? false) ||
            (config.description?.toLowerCase().includes(term) ?? false) ||
            config.config_key.toLowerCase().includes(term)
        ),
      }))
      .filter((section) => section.configs.length > 0)
  }, [categorizedSections, activeCategory, searchTerm])

  const hasChanges = Object.keys(editedValues).length > 0

  const handleValueChange = (key: string, value: string) => {
    setEditedValues((prev) => ({ ...prev, [key]: value }))
  }

  const saveAllChanges = async () => {
    try {
      for (const [key, value] of Object.entries(editedValues)) {
        await updateConfig.mutateAsync({ key, value })
      }
      setEditedValues({})
      toast.success(`Saved ${Object.keys(editedValues).length} changes`)
    } catch (error) {
      toast.error(`Failed to save: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }
  }

  const handleDiscard = () => {
    setEditedValues({})
    toast('Changes discarded', { icon: '\u21a9\ufe0f', duration: 2000 })
  }

  const handleResetToDefaults = async () => {
    if (
      askConfirm(
        'Reset ALL settings to factory defaults? This cannot be undone and will affect optimizer behavior.'
      )
    ) {
      try {
        await resetConfig.mutateAsync()
        setEditedValues({})
        toast.success('All settings reset to factory defaults')
      } catch (error) {
        toast.error(`Failed to reset: ${error instanceof Error ? error.message : 'Unknown error'}`)
      }
    }
  }

  const ready = !isLoading && !error

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageBand
        variant="lander"
        icon={TreePine}
        title="Summer Setup"
        subtitle="How the bunk optimizer and request processing work"
      />

      <nav className={PAGE_TAB_BAR['rule-row']} aria-label="Summer setup sections">
        {SUMMER_SETUP_TABS.map((entry) => {
          const isActive = entry.id === activeTab.id
          return (
            <PageTab
              key={entry.id}
              look="pill"
              to={keepSeason(`${SUMMER_SETUP_PATH}/${entry.id}`, search)}
              active={isActive}
              aria-current={isActive ? 'page' : undefined}
              icon={entry.icon}
            >
              {entry.label}
            </PageTab>
          )
        })}
        {/* One button for both tabs: it resets both at once. */}
        {ready && (
          <button
            onClick={handleResetToDefaults}
            disabled={resetConfig.isPending}
            className={`${BUTTON_LOOK.redTextSm} ml-auto`}
            title="Reset all settings to factory defaults"
          >
            {resetConfig.isPending ? (
              <Spinner icon="refresh" size="4" />
            ) : (
              <RotateCcw className="h-4 w-4" />
            )}
            Reset to Defaults
          </button>
        )}
      </nav>

      {isLoading && (
        <div className="flex items-center justify-center py-20">
          <SpinnerRing variant="lodge" />
        </div>
      )}
      {error && <ErrorPanel variant="config" title="Failed to load configuration" />}

      {ready && (
        <div>
          {/* Scale guide: a pull tab on the right edge */}
          <ScaleGuideSidebar activeCategory={activeCategory} />

          {/* Search */}
          <div className="mb-5 sm:mb-6">
            <ToolbarSearch
              variant="config"
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search settings..."
              clear={searchTerm ? { onClick: () => setSearchTerm('') } : undefined}
            />
          </div>

          {/* Sections */}
          <div className="space-y-4">
            {filteredSections.map((section, index) => (
              <SectionCard
                key={section.id}
                section={section}
                editedValues={editedValues}
                onValueChange={handleValueChange}
                defaultExpanded={index < 3}
              />
            ))}

            {filteredSections.length === 0 && (
              <EmptyPanel variant="config" icon={Search} title="No settings found" />
            )}
          </div>

          {/* Floating Action Buttons */}
          {hasChanges && (
            <ToolbarRow variant="floatingSave">
              <button
                onClick={handleDiscard}
                className={BUTTON_LOOK.mutedOutlineLg}
                title="Discard unsaved changes"
              >
                <X className="h-5 w-5" />
                <span className="hidden sm:inline">Discard</span>
              </button>
              <button
                onClick={saveAllChanges}
                disabled={updateConfig.isPending}
                className={BUTTON_LOOK.forestSaveLg}
              >
                {updateConfig.isPending ? (
                  <>
                    <Spinner size="5" /> Saving...
                  </>
                ) : (
                  <>
                    <Save className="h-5 w-5" /> Save {Object.keys(editedValues).length}
                  </>
                )}
              </button>
            </ToolbarRow>
          )}
        </div>
      )}
    </div>
  )
}
