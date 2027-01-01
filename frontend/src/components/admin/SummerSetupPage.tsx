/** Summer › Setup: the settings only Summer uses (#3511). Was Manage › Configuration. */
import { useState, useMemo } from 'react'
import { useLocation, useParams } from 'react-router'
import { PageBand } from '../../kit/PageBand'
import { PageTab, PAGE_TAB_BAR } from '../../kit/PageTab'
import { Save, RotateCcw, Search, TreePine, X } from 'lucide-react'
import { FailedLine } from '../../kit/QueryGuard'
import { EmptyPanel, ErrorPanel, LoadingBlock, Spinner } from '../../kit/States'
import toast from '../../kit/toast'
import { useSolverConfig, type ConfigWithMetadata } from '../../hooks/useSolverConfig'
import { useUpdateSolverConfig, useResetSolverConfig } from '../../hooks/useSolverConfigMutation'
import { SectionCard } from './SectionCard'
import { ToolbarRow } from '../../kit/ToolbarParts'
import { ToolbarSearch } from '../../kit/ToolbarSearch'
import { ScaleGuideSidebar } from './ScaleGuideSidebar'
import { SUMMER_SETUP_PATH, SUMMER_SETUP_TABS } from '../../config/summerSetup'
import { keepSeason } from '../../utils/programUrls'
import { rangeProblem, settingKey, settingRange } from '../../utils/settingRange'
import { askConfirm } from '../../kit/confirm'
import { KIT_BTN, KIT_BTN2, KIT_BTN_DANGER2 } from '../../kit/tokens'

/** The settings table also holds each season's goals, grades and dates, which Manage edits. */
const SOLVER_CATEGORIES = new Set(['constraint', 'objective'])

export function SummerSetupPage() {
  const { tab } = useParams<{ tab?: string }>()
  const { search } = useLocation()
  // A mistyped tab opens the first one rather than an empty page, as on Weekend › Setup.
  const activeTab = SUMMER_SETUP_TABS.find((entry) => entry.id === tab) ?? SUMMER_SETUP_TABS[0]
  const [searchTerm, setSearchTerm] = useState('')
  const [editedValues, setEditedValues] = useState<Record<string, string>>({})

  const { data: solverConfigData, isLoading, error, refetch } = useSolverConfig()
  const updateConfig = useUpdateSolverConfig()
  const resetConfig = useResetSolverConfig()

  const sections = useMemo(
    () =>
      (solverConfigData?.sections ?? [])
        .map((section) => ({
          ...section,
          configs: section.configs.filter((config) => SOLVER_CATEGORIES.has(config.category)),
        }))
        .filter((section) => section.configs.length > 0),
    [solverConfigData?.sections]
  )

  // Filter sections by search term
  const filteredSections = useMemo(() => {
    if (!searchTerm.trim()) return sections

    const term = searchTerm.toLowerCase()
    return sections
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
  }, [sections, searchTerm])

  const hasChanges = Object.keys(editedValues).length > 0

  const handleValueChange = (key: string, value: string) => {
    setEditedValues((prev) => ({ ...prev, [key]: value }))
  }

  const saveAllChanges = async () => {
    // The line under the box can be out of sight: a search or a closed section hides it, never the Save button.
    const configs = sections.flatMap((section) => section.configs)
    const nameOf = (config: ConfigWithMetadata) =>
      config.metadata?.friendly_name ?? config.config_key
    for (const config of configs) {
      const typed = editedValues[settingKey(config)]
      const problem = typed === undefined ? null : rangeProblem(typed, settingRange(config))
      if (problem) {
        toast.error(`Nothing saved. ${nameOf(config)}: ${problem}`)
        return
      }
    }
    // One setting at a time, and the first one refused ends the save.
    const saved: Record<string, string> = {}
    let refused: { name: string; why: string } | null = null
    for (const [key, value] of Object.entries(editedValues)) {
      try {
        await updateConfig.mutateAsync({ key, value })
        saved[key] = value
      } catch (error) {
        const config = configs.find((c) => settingKey(c) === key)
        refused = {
          name: config ? nameOf(config) : key,
          why: error instanceof Error ? error.message : 'Unknown error',
        }
        break
      }
    }
    // What was not stored stays: the refused setting, those after it, and what was typed while the save ran.
    setEditedValues((now) =>
      Object.fromEntries(Object.entries(now).filter(([key, value]) => value !== saved[key]))
    )
    const count = Object.keys(saved).length
    const stored = `Saved ${count} ${count === 1 ? 'change' : 'changes'}`
    if (refused === null) toast.success(stored)
    else if (count === 0) toast.error(`Nothing saved. ${refused.name}: ${refused.why}`)
    else toast.error(`${refused.name} not saved: ${refused.why.replace(/\.$/, '')}. ${stored}.`)
  }

  const handleDiscard = () => {
    setEditedValues({})
    toast('Changes discarded', { icon: '\u21a9\ufe0f', duration: 2000 })
  }

  const handleResetToDefaults = async () => {
    if (
      await askConfirm({
        title: 'Reset ALL settings to factory defaults?',
        message: 'This cannot be undone and will affect optimizer behavior.',
        confirmLabel: 'Reset to Defaults',
        danger: true,
      })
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

  const ready = solverConfigData !== undefined

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageBand
        variant="lander"
        icon={TreePine}
        title="Summer Setup"
        subtitle="How the bunk optimizer works"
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
        {ready && (
          <button
            onClick={handleResetToDefaults}
            disabled={resetConfig.isPending}
            className={`${KIT_BTN_DANGER2} ml-auto`}
            title="Reset all settings to factory defaults"
          >
            {resetConfig.isPending ? <Spinner size="4" /> : <RotateCcw className="h-4 w-4" />}
            Reset to Defaults
          </button>
        )}
      </nav>

      {isLoading && <LoadingBlock />}
      {error && ready && <FailedLine onRetry={() => void refetch()} />}
      {error && !ready && <ErrorPanel title="Failed to load configuration" />}

      {ready && (
        <div>
          {/* Scale guide: a pull tab on the right edge */}
          <ScaleGuideSidebar />

          {/* Search: at the left, not at the right end as above every other list, because the open Scales guide covers
              the right end of this row on a laptop. */}
          <ToolbarRow variant="list" className="mb-3">
            <ToolbarSearch
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search settings..."
              clear={searchTerm ? { onClick: () => setSearchTerm('') } : undefined}
            />
          </ToolbarRow>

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
              <EmptyPanel icon={Search} title="No settings found" />
            )}
          </div>

          {/* Floating Action Buttons */}
          {hasChanges && (
            <ToolbarRow variant="floatingSave">
              <button onClick={handleDiscard} className={KIT_BTN2} title="Discard unsaved changes">
                <X className="h-5 w-5" />
                <span className="hidden sm:inline">Discard</span>
              </button>
              <button
                onClick={saveAllChanges}
                disabled={updateConfig.isPending}
                className={KIT_BTN}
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
