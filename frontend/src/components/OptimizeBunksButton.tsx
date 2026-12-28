/**
 * OptimizeBunksButton - Level-of-effort selector for solver optimization
 *
 * The white step of Summer's strip (`StepStrip`): Optimize, and beside it the
 * menu that sets how long the solver may take. The list's colours go from
 * cool to hot with the time.
 */

import { useState, useRef, useEffect, useCallback } from 'react'
import { Wand2, ChevronDown, Zap, Flame, TreePine, Mountain } from 'lucide-react'
import { createPortal } from 'react-dom'
import { PopoverCard } from '../kit/PopoverCard'
import { Spinner } from '../kit/States'
import { Chip } from '../kit/Chip'
import type { ChipTone } from '../kit/chipLooks'
import { Checkbox } from '../kit/Checkbox'
import { Step, StepButton } from '../kit/StepStrip'

// Optimization levels with their configurations
export interface OptimizationLevel {
  id: string
  name: string
  shortName: string
  timeLimit: number // seconds
  description: string
  icon: React.ElementType
  warmth: 'cool' | 'warm' | 'hot' | 'blazing'
}

// Default level constant - guaranteed to exist
const DEFAULT_LEVEL: OptimizationLevel = {
  id: 'standard',
  name: 'Standard',
  shortName: 'Standard',
  timeLimit: 60,
  description: 'Balanced optimization (default)',
  icon: TreePine,
  warmth: 'warm',
}

// eslint-disable-next-line react-refresh/only-export-components -- Config constant needed by other components
export const OPTIMIZATION_LEVELS: OptimizationLevel[] = [
  {
    id: 'quick',
    name: 'Quick Check',
    shortName: 'Quick',
    timeLimit: 30,
    description: 'Fast scan for obvious improvements',
    icon: Zap,
    warmth: 'cool',
  },
  DEFAULT_LEVEL,
  {
    id: 'thorough',
    name: 'Thorough',
    shortName: 'Thorough',
    timeLimit: 180,
    description: 'Deep exploration of possibilities',
    icon: Flame,
    warmth: 'hot',
  },
  {
    id: 'deep-think',
    name: 'Deep Think',
    shortName: 'Deep',
    timeLimit: 300,
    description: 'Comprehensive search for best solution',
    icon: Mountain,
    warmth: 'blazing',
  },
]

const STORAGE_KEY = 'bunking-optimization-level'

function getStoredLevel(): string {
  if (typeof window === 'undefined') return 'standard'
  return localStorage.getItem(STORAGE_KEY) ?? 'standard'
}

function setStoredLevel(levelId: string): void {
  if (typeof window !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, levelId)
  }
}

// The list's colours by warmth
const warmthStyles = {
  cool: {
    ring: 'ring-blue-400/30',
    text: 'text-blue-600 dark:text-blue-400',
    bg: 'bg-blue-50 dark:bg-blue-950/30',
    iconBg: 'bg-blue-100 dark:bg-blue-900/50',
  },
  warm: {
    ring: 'ring-green-400/30',
    text: 'text-green-600 dark:text-green-400',
    bg: 'bg-green-50 dark:bg-green-950/30',
    iconBg: 'bg-green-100 dark:bg-green-900/50',
  },
  hot: {
    ring: 'ring-orange-400/40',
    text: 'text-orange-600 dark:text-orange-400',
    bg: 'bg-orange-50 dark:bg-orange-950/30',
    iconBg: 'bg-orange-100 dark:bg-orange-900/50',
  },
  blazing: {
    ring: 'ring-red-400/50',
    text: 'text-red-600 dark:text-red-400',
    bg: 'bg-red-50 dark:bg-red-950/30',
    iconBg: 'bg-red-100 dark:bg-red-900/50',
  },
}

// The time chip's pick by warmth; `warmthStyles` stays because the level card reads it too.
const WARMTH_CHIP_TONE = {
  cool: 'sky',
  warm: 'ok',
  hot: 'orange',
  blazing: 'red',
} as const satisfies Record<keyof typeof warmthStyles, ChipTone>

// The selected level's dot, by warmth (hot and blazing pulse).
const WARMTH_DOT_TONE = {
  cool: 'dot-cool',
  warm: 'dot-warm',
  hot: 'dot-hot-pulse',
  blazing: 'dot-blazing-pulse',
} as const satisfies Record<keyof typeof warmthStyles, ChipTone>

function formatTime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const remaining = seconds % 60
  return remaining > 0 ? `${minutes}m ${remaining}s` : `${minutes}m`
}

export interface OptimizeBunksButtonProps {
  /** Whether the solver is currently running */
  isSolving: boolean
  /** Whether results are being applied */
  isApplyingResults: boolean
  /** Callback when user clicks to run solver with selected time limit and respectLocks flag */
  onRunSolver: (timeLimit: number, respectLocks: boolean) => void
  /** Whether to respect locked bunk assignments */
  respectLocks: boolean
  /** Callback when respectLocks toggle changes */
  onRespectLocksChange: (value: boolean) => void
  /** Number of currently locked cabins (0 = full solve, >0 = partial re-solve) */
  lockedCount?: number
  /** Number of unlocked cabins that will be re-solved */
  unlockedCount?: number
}

export default function OptimizeBunksButton({
  isSolving,
  isApplyingResults,
  onRunSolver,
  respectLocks,
  onRespectLocksChange,
  lockedCount = 0,
  unlockedCount = 0,
}: OptimizeBunksButtonProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [selectedLevelId, setSelectedLevelId] = useState(getStoredLevel)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const arrowRef = useRef<HTMLButtonElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const [dropdownPosition, setDropdownPosition] = useState({
    top: 0,
    left: 0,
    width: 0,
  })

  // Default to standard level if stored level not found
  const selectedLevel = OPTIMIZATION_LEVELS.find((l) => l.id === selectedLevelId) ?? DEFAULT_LEVEL
  const isDisabled = isSolving || isApplyingResults

  // Update dropdown position when opening
  const updateDropdownPosition = useCallback(() => {
    if (buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect()
      setDropdownPosition({
        top: rect.bottom + 4,
        left: rect.left,
        width: Math.max(rect.width, 280),
      })
    }
  }, [])

  // Handle click outside to close dropdown
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node) &&
        !buttonRef.current?.contains(event.target as Node) &&
        // Its own click closes the menu; closed here first, that click would open it again.
        !arrowRef.current?.contains(event.target as Node)
      ) {
        setIsOpen(false)
      }
    }

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen])

  // Handle escape key to close dropdown.
  //
  // CORRECT AS-IS, no overlay token (kindred#2237): same self-limiting shape
  // as `CsvPipelineIndicator` -- the portal dropdown below IS an overlay
  // surface, but it's dismissed by the outside-mousedown listener directly
  // above, and no other Escape-handling surface is expected to coexist with
  // it open.
  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsOpen(false)
        buttonRef.current?.focus()
      }
    }

    if (isOpen) {
      document.addEventListener('keydown', handleEscape)
      return () => document.removeEventListener('keydown', handleEscape)
    }
  }, [isOpen])

  // Handle level selection
  const handleSelectLevel = (level: OptimizationLevel) => {
    setSelectedLevelId(level.id)
    setStoredLevel(level.id)
    setIsOpen(false)
  }

  // Handle main button click
  const handleMainClick = () => {
    if (isDisabled) return
    setIsOpen(false)
    onRunSolver(selectedLevel.timeLimit, respectLocks)
  }

  // Handle chevron click to toggle dropdown
  const handleDropdownToggle = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (isDisabled) return
    if (!isOpen) {
      updateDropdownPosition()
    }
    setIsOpen(!isOpen)
  }

  const LevelIcon = selectedLevel.icon

  // Get button text based on state
  const getButtonText = () => {
    if (isSolving) return 'Optimizing...'
    if (isApplyingResults) return 'Applying...'
    // "Solve" signals a partial re-solve — only accurate when locks are actually
    // respected. With respectLocks off the solver ignores locks (full re-solve),
    // so the label stays "Optimize" even if locked cabins exist.
    if (respectLocks && lockedCount > 0) return 'Solve'
    return 'Optimize'
  }

  return (
    <>
      <Step tone="white" busy={isDisabled}>
        <StepButton
          part="main"
          ref={buttonRef}
          onClick={handleMainClick}
          disabled={isDisabled}
          aria-label={`Optimize bunks using ${selectedLevel.name} mode (${formatTime(selectedLevel.timeLimit)})`}
          icon={isSolving ? <Spinner size="4" /> : <Wand2 className="h-[15px] w-[15px]" />}
        >
          {getButtonText()}
        </StepButton>
        <StepButton
          part="more"
          ref={arrowRef}
          onClick={handleDropdownToggle}
          disabled={isDisabled}
          aria-expanded={isOpen}
          aria-haspopup="listbox"
          aria-label="Select optimization level"
        >
          <LevelIcon className="h-3 w-3 max-xl:hidden" />
          {formatTime(selectedLevel.timeLimit)}
          <ChevronDown
            className={`h-3 w-3 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
          />
        </StepButton>
      </Step>

      {/* Dropdown menu - rendered in portal */}
      {isOpen &&
        createPortal(
          <PopoverCard
            variant="optimize-menu"
            ref={dropdownRef}
            role="listbox"
            aria-label="Optimization levels"
            style={{
              top: dropdownPosition.top,
              left: dropdownPosition.left,
              minWidth: dropdownPosition.width,
            }}
          >
            {/* Header */}
            <div className="bg-muted/50 border-border border-b px-4 py-2.5">
              <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
                Optimization Level
              </p>
            </div>

            {/* Options */}
            <div className="py-1">
              {OPTIMIZATION_LEVELS.map((level) => {
                const levelWarmth = warmthStyles[level.warmth]
                const isSelected = level.id === selectedLevelId
                const Icon = level.icon

                return (
                  <button
                    key={level.id}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelectLevel(level)}
                    className={`flex w-full items-center gap-3 px-3 py-2.5 transition-all duration-150 ${isSelected ? levelWarmth.bg + ' ' + levelWarmth.ring + ' ring-1 ring-inset' : 'hover:bg-muted/50'} `}
                  >
                    {/* Icon with warmth-colored background */}
                    <div
                      className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg ${levelWarmth.iconBg} transition-all duration-200`}
                    >
                      <Icon className={`h-4.5 w-4.5 ${levelWarmth.text}`} />
                    </div>

                    {/* Text content */}
                    <div className="flex-1 text-left">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-sm font-semibold ${isSelected ? levelWarmth.text : 'text-foreground'}`}
                        >
                          {level.name}
                        </span>
                        <Chip
                          shape="pill"
                          tone={isSelected ? WARMTH_CHIP_TONE[level.warmth] : 'stone'}
                        >
                          {formatTime(level.timeLimit)}
                        </Chip>
                      </div>
                      <p className="text-muted-foreground mt-0.5 text-xs">{level.description}</p>
                    </div>

                    {/* Selection indicator */}
                    {isSelected && (
                      <Chip
                        as="div"
                        shape="dot"
                        tone={WARMTH_DOT_TONE[level.warmth]}
                        className="flex-shrink-0"
                      />
                    )}
                  </button>
                )
              })}
            </div>

            {/* Lock toggle */}
            <div className="border-border border-t px-4 py-2.5">
              <label className="flex cursor-pointer items-center gap-2">
                <Checkbox
                  checked={respectLocks}
                  onChange={(e) => onRespectLocksChange(e.target.checked)}
                  look="accentSm"
                />
                <span className="text-muted-foreground text-xs">Respect locked assignments</span>
              </label>
            </div>

            {/* Partial re-solve scope line — only when locks are respected AND
                  cabins are locked. With respectLocks off the solve is a full
                  re-solve, so describing it as "Locked N · Re-solving M" would
                  misrepresent the mode.
                  Stream C: the 13-cap "Allow up to 13 per cabin" checkbox was
                  removed; the smart orchestrator auto-uses overflow only when
                  strict 12-cap is infeasible, minimally. */}
            {respectLocks && lockedCount > 0 && (
              <div className="border-border border-t px-4 py-2">
                <p className="text-muted-foreground text-xs">
                  {`Locked ${lockedCount} · Re-solving ${unlockedCount}`}
                </p>
              </div>
            )}

            {/* Footer hint */}
            <div className="bg-muted/30 border-border border-t px-4 py-2">
              <p className="text-muted-foreground text-center text-[10px]">
                Longer times explore more possibilities for better results
              </p>
            </div>
          </PopoverCard>,
          document.body
        )}
    </>
  )
}

// eslint-disable-next-line react-refresh/only-export-components -- Utility function needed for time display consistency
export { formatTime }
