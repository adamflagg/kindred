/**
 * SolverProgressModal - Beautiful solver progress and results display
 *
 * Design: "Campfire Meditation" - warm, calming progress visualization
 * that shows meaningful feedback during the optimization process.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { DialogFrame } from '../kit/DialogFrame'
import {
  Flame,
  CheckCircle2,
  XCircle,
  TreePine,
  Users,
  ArrowRight,
  Sparkles,
  Clock,
  Target,
  AlertTriangle,
  X,
  Minimize2,
} from 'lucide-react'
import { Card } from '../kit/CardSurface'
import { Chip } from '../kit/Chip'
import { FigureStrip, StripFigure } from '../kit/FigureStrip'
import { StateLine } from '../kit/States'
import {
  KIT_BODY,
  KIT_BTN,
  KIT_GLYPH_BTN,
  KIT_SMALL,
  KIT_WARN_INK,
  KIT_WARN_LINE,
} from '../kit/tokens'
import { skippedHeading } from '../services/solver'
import type { SkippedCamper } from '../types/api-generated'
import { bunkAreaTone } from '../utils/bunkAreaTone'
import { saysCancelled } from '../utils/cancelled'

// Solver progress phases
export type SolverPhase =
  | 'starting'
  | 'loading'
  | 'searching'
  | 'optimizing'
  | 'finalizing'
  | 'completed'
  | 'failed'
  | 'applying'

/** A parent do-not-bunk that yielded to a parent bunk-with, with names already resolved (by SessionView). */
export interface ResolvedParentSeparationYield {
  subjectName: string
  targetName: string
  protectedCamperName: string
}

/** Two campers staff, or a family on the phone, asked to keep apart who share a cabin in the finished plan. */
export interface BrokenKeepApart {
  names: [string, string]
  cabin: string
  /** Who gets a family request because the keep-apart gave way: a first name, or the full one if the pair share it. */
  gaveWayFor?: string
  /** The family asked for it, not staff. */
  askedByFamily?: boolean
}

const keepApartWords = (pairs: readonly BrokenKeepApart[]) =>
  plural(pairs.length, pairs.some((p) => p.askedByFamily) ? 'keep-apart' : 'staff keep-apart')

export interface CamperInCabin {
  name: string
  cabin: string
}

// Stats from solver results
export interface SolverResultStats {
  satisfied_request_count?: number | undefined
  satisfied_constraints?: number | undefined
  total_requests?: number | undefined
  total_constraints?: number | undefined
  assignments_changed?: number | undefined
  new_assignments?: number | undefined
  duration_seconds?: number | undefined
  request_validation?:
    | {
        impossible_requests: number
        affected_campers: number
      }
    | undefined
  /** Campers the solver placed whose cabin could not be saved, and why. */
  skipped_campers?: SkippedCamper[] | undefined
  staff_keep_aparts_broken?: BrokenKeepApart[] | undefined
  parent_separation_yields?: ResolvedParentSeparationYield[] | undefined
  /** Campers with a family request the solver could have met, and none was. */
  campers_without_family_request?: CamperInCabin[] | undefined
  /** Last year's cabins could not be read, so the run did not keep anyone from moving down a cabin level. */
  last_year_unread?: boolean | undefined
}

export interface SolverProgressState {
  isOpen: boolean
  phase: SolverPhase
  elapsedSeconds: number
  timeLimit: number
  scenarioName?: string | undefined
  stats?: SolverResultStats | undefined
  errorMessage?: string | undefined
  /** With phase `failed`: the solver found cabins, but saving them went wrong. */
  saveFailed?: boolean | undefined
}

interface SolverProgressModalProps {
  state: SolverProgressState
  onClose: () => void
  onMinimize?: () => void
}

// Phase configurations with visual styling
const phaseConfig: Record<
  SolverPhase,
  {
    label: string
    sublabel: string
    icon: React.ElementType
    color: string
    bgGlow: string
  }
> = {
  starting: {
    label: 'Starting Up',
    sublabel: 'Preparing optimization engine...',
    icon: Sparkles,
    color: 'text-amber-500 dark:text-amber-400',
    bgGlow: 'from-amber-500/10',
  },
  loading: {
    label: 'Loading Data',
    sublabel: 'Gathering camper information...',
    icon: Users,
    color: 'text-blue-500 dark:text-blue-400',
    bgGlow: 'from-blue-500/10',
  },
  searching: {
    label: 'Searching',
    sublabel: 'Finding valid bunk arrangements...',
    icon: Target,
    color: 'text-amber-500 dark:text-amber-400',
    bgGlow: 'from-amber-500/15',
  },
  optimizing: {
    label: 'Optimizing',
    sublabel: 'Maximizing request satisfaction...',
    icon: Flame,
    color: 'text-orange-500 dark:text-orange-400',
    bgGlow: 'from-orange-500/20',
  },
  finalizing: {
    label: 'Finalizing',
    sublabel: 'Polishing the solution...',
    icon: TreePine,
    color: 'text-green-500 dark:text-green-400',
    bgGlow: 'from-green-500/15',
  },
  completed: {
    label: 'Complete',
    sublabel: 'Optimization finished!',
    icon: CheckCircle2,
    color: 'text-green-500 dark:text-green-400',
    bgGlow: 'from-green-500/20',
  },
  failed: {
    label: 'Failed',
    sublabel: 'Unable to find a solution',
    icon: XCircle,
    color: 'text-red-500 dark:text-red-400',
    bgGlow: 'from-red-500/15',
  },
  applying: {
    label: 'Applying',
    sublabel: 'Saving assignments...',
    icon: ArrowRight,
    color: 'text-blue-500 dark:text-blue-400',
    bgGlow: 'from-blue-500/15',
  },
}

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  if (mins === 0) return `${secs}s`
  return `${mins}m ${secs}s`
}

function formatPercentage(value: number, total: number): string {
  if (total === 0) return '0%'
  return `${Math.round((value / total) * 100)}%`
}

// Animated ember particles for the background
function EmberParticles() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {[...Array(6)].map((_, i) => (
        <div
          key={i}
          className="animate-float absolute h-1 w-1 rounded-full bg-amber-400/60 dark:bg-amber-300/60"
          style={{
            left: `${15 + i * 15}%`,
            animationDelay: `${i * 0.5}s`,
            animationDuration: `${3 + (i % 3)}s`,
          }}
        />
      ))}
    </div>
  )
}

// Animated progress ring
function ProgressRing({
  progress,
  size = 120,
  strokeWidth = 8,
}: {
  progress: number
  size?: number
  strokeWidth?: number
}) {
  const radius = (size - strokeWidth) / 2
  const circumference = radius * 2 * Math.PI
  const offset = circumference - (progress / 100) * circumference

  return (
    <svg width={size} height={size} className="-rotate-90 transform">
      {/* Background ring */}
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        className="text-muted/30"
      />
      {/* Progress ring */}
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="url(#progressGradient)"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        className="transition-all duration-500 ease-out"
      />
      {/* Gradient definition */}
      <defs>
        <linearGradient id="progressGradient" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="rgb(251 191 36)" /> {/* amber-400 */}
          <stop offset="50%" stopColor="rgb(249 115 22)" /> {/* orange-500 */}
          <stop offset="100%" stopColor="rgb(34 197 94)" /> {/* green-500 */}
        </linearGradient>
      </defs>
    </svg>
  )
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** One thing staff should know about the run: a heading, why it happened, a line each, and what to do. */
function Notice({
  title,
  why,
  next,
  children,
}: {
  title: string
  why?: string
  next?: string | false | undefined
  /** The lines, as list items. */
  children?: ReactNode
}) {
  return (
    <div className={`${KIT_WARN_LINE} ${KIT_BODY} flex items-start gap-2 px-3 py-2`}>
      <AlertTriangle className={`${KIT_WARN_INK} mt-0.5 h-4 w-4 flex-shrink-0`} />
      <div className="min-w-0 flex-1">
        <b className={KIT_WARN_INK}>{title}</b>
        {why && <p className={KIT_SMALL}>{why}</p>}
        {children}
        {next && <p className={`${KIT_SMALL} mt-1`}>{next}</p>}
      </div>
    </div>
  )
}

const CabinChip = ({ name }: { name: string }) => (
  <Chip shape="pill" tone={bunkAreaTone(name)}>
    {name}
  </Chip>
)

/** Everything the finished run could not do, worst first. */
function RunNotices({ stats }: { stats: SolverResultStats }) {
  const skipped = stats.skipped_campers ?? []
  const keepAparts = stats.staff_keep_aparts_broken ?? []
  const parentYields = stats.parent_separation_yields ?? []
  const leftOut = stats.campers_without_family_request ?? []
  const impossible = stats.request_validation?.impossible_requests ?? 0
  return (
    <>
      {skipped.length > 0 && (
        <Notice
          title={skippedHeading(skipped.length)}
          next={
            skipped.length === 1
              ? 'This camper stays where they were.'
              : 'They stay where they were.'
          }
        >
          <ul className="mt-1 space-y-0.5">
            {skipped.map(({ person_cm_id, name, reason }) => (
              <li key={person_cm_id}>{`${name}: ${reason}`}</li>
            ))}
          </ul>
        </Notice>
      )}
      {keepAparts.length > 0 && (
        <Notice
          title={`${keepApartWords(keepAparts)} not kept`}
          why="The solver found no plan that meets every staff and family request, so it put these pairs in one cabin."
          next="To fix one, move a camper on the board."
        >
          <ul className="mt-1 space-y-0.5">
            {keepAparts.map(({ names: [one, other], cabin, gaveWayFor }) => (
              <li key={`${one}|${other}|${cabin}`}>
                <b>{one}</b> and{' '}
                <span className="whitespace-nowrap">
                  <b>{other}</b> <CabinChip name={cabin} />
                </span>
                {gaveWayFor !== undefined && (
                  <p className={KIT_SMALL}>Together so that {gaveWayFor} gets a family request.</p>
                )}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {/* #1638 Stream C — parent "keep-apart" overridden by a parent "bunk-with". */}
      {parentYields.length > 0 && (
        <Notice
          title={`${parentYields.length} parent “do-not-bunk”${parentYields.length === 1 ? '' : 's'} overridden`}
        >
          <ul className="mt-1 space-y-0.5">
            {parentYields.map((y) => (
              <li key={`${y.subjectName}|${y.targetName}`}>
                {`${y.subjectName} ↔ ${y.targetName} — placed together to honor ${y.protectedCamperName}'s only parent request; ${y.subjectName}'s parent asked to keep them apart`}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {leftOut.length > 0 && (
        <Notice title={`${plural(leftOut.length, 'camper')} got none of their family requests`}>
          <ul className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5">
            {leftOut.map(({ name, cabin }) => (
              <li key={`${name}|${cabin}`}>
                <b>{name}</b> <CabinChip name={cabin} />
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {stats.last_year_unread && (
        <Notice
          title="Couldn't load last year's cabins"
          why="So some campers may have moved down a cabin level. Run Optimize again to avoid that."
        />
      )}
      {impossible > 0 && (
        <Notice
          title={`${plural(impossible, 'request')} skipped`}
          why="Open Pre-Check for the breakdown by reason"
        />
      )}
    </>
  )
}

export default function SolverProgressModal({
  state,
  onClose,
  onMinimize,
}: SolverProgressModalProps) {
  const {
    isOpen,
    phase,
    elapsedSeconds,
    timeLimit,
    scenarioName,
    stats,
    errorMessage,
    saveFailed,
  } = state

  const config = phaseConfig[phase]
  const Icon = config.icon
  const isInProgress = [
    'starting',
    'loading',
    'searching',
    'optimizing',
    'finalizing',
    'applying',
  ].includes(phase)
  const isComplete = phase === 'completed'
  const isFailed = phase === 'failed'
  const cancelled = isFailed && saysCancelled(errorMessage)
  const brokenPairs = (isComplete ? stats?.staff_keep_aparts_broken : undefined) ?? []
  const brokenKeepAparts = brokenPairs.length

  const Mark = brokenKeepAparts > 0 ? AlertTriangle : config.icon

  let sublabel = config.sublabel
  if (cancelled) sublabel = 'Nothing was changed'
  else if (isFailed && saveFailed) sublabel = 'Problem saving the results'
  if (brokenKeepAparts > 0)
    sublabel = `Saved, but ${keepApartWords(brokenPairs)} ${brokenKeepAparts === 1 ? 'was' : 'were'} not kept.`

  // Calculate progress percentage based on elapsed time and phase
  const progressPercent = isInProgress
    ? Math.min(95, (elapsedSeconds / timeLimit) * 100)
    : isComplete
      ? 100
      : 0

  const satisfied = stats?.satisfied_request_count ?? stats?.satisfied_constraints ?? 0
  const total = stats?.total_requests ?? stats?.total_constraints ?? 0

  // Calculate estimated time remaining
  const estimatedRemaining = Math.max(0, timeLimit - elapsedSeconds)

  if (!isOpen) return null

  return createPortal(
    // Backdrop with blur — decorative; click-to-close (when not
    // in-progress) is a mouse convenience on top of the real close
    // control, not the only path to close.
    <DialogFrame variant="progress" onScrimClick={isInProgress ? undefined : onClose}>
      {/* Ambient glow background */}
      <div
        className={`absolute inset-0 bg-gradient-to-b ${brokenKeepAparts > 0 ? 'from-amber-500/15' : config.bgGlow} pointer-events-none to-transparent opacity-50`}
      />

      {/* Ember particles for in-progress states */}
      {isInProgress && <EmberParticles />}

      {/* The card never outgrows the screen: only the notices scroll, so the figures and Done stay in view. */}
      <div className="relative flex max-h-[calc(100dvh-2rem)] flex-col">
        {/* Header */}
        <div
          data-testid="solver-head"
          className={`flex items-start justify-between px-5 pt-4 ${isInProgress ? 'pb-4' : 'pb-3'}`}
        >
          <div className="flex items-start gap-2.5">
            {!isInProgress && (
              <Mark
                className={`mt-1 h-5 w-5 flex-shrink-0 ${brokenKeepAparts > 0 ? KIT_WARN_INK : config.color}`}
              />
            )}
            <div>
              <h2 className="font-display text-foreground text-xl font-bold">{config.label}</h2>
              <p className="text-muted-foreground mt-0.5 text-sm">{sublabel}</p>
              {scenarioName && (
                <p className="text-primary mt-1 text-xs font-medium">Scenario: {scenarioName}</p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1">
            {onMinimize && isInProgress && (
              <button onClick={onMinimize} className={KIT_GLYPH_BTN} aria-label="Minimize">
                <Minimize2 className="text-muted-foreground h-4 w-4" />
              </button>
            )}
            {!isInProgress && (
              <button onClick={onClose} className={KIT_GLYPH_BTN} aria-label="Close">
                <X className="text-muted-foreground h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Progress visualization for in-progress states */}
        {isInProgress && (
          <div className="flex flex-col items-center px-6 pt-6 pb-12">
            {/* Progress ring with icon */}
            <div className="relative">
              <ProgressRing progress={progressPercent} size={140} strokeWidth={10} />
              <div className="absolute inset-0 flex items-center justify-center">
                <div
                  className={`flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-amber-100 to-orange-100 dark:from-amber-900/50 dark:to-orange-900/50 ${phase === 'optimizing' ? 'animate-pulse' : ''} `}
                >
                  <Icon className={`h-8 w-8 ${config.color}`} />
                </div>
              </div>
            </div>

            {/* Time display */}
            <div className="mt-6 text-center">
              <div className="flex items-center justify-center gap-2 font-mono text-2xl font-bold">
                <Clock className="text-muted-foreground h-5 w-5" />
                <span>{formatTime(elapsedSeconds)}</span>
              </div>
              <p className="text-muted-foreground mt-1 text-sm">
                {estimatedRemaining > 0
                  ? `up to ${formatTime(estimatedRemaining)} remaining`
                  : 'Wrapping up...'}
              </p>
            </div>

            {/* Phase indicator dots */}
            <div className="mt-6 flex items-center gap-2">
              {['loading', 'searching', 'optimizing', 'finalizing'].map((p, i) => {
                const phases = ['loading', 'searching', 'optimizing', 'finalizing']
                const currentIndex = phases.indexOf(phase)

                let dotClass: string
                if (i === currentIndex) dotClass = 'w-8 bg-amber-500 dark:bg-amber-400'
                else if (i < currentIndex) dotClass = 'w-2 bg-green-500 dark:bg-green-400'
                else dotClass = 'w-2 bg-muted'

                return (
                  <div
                    key={p}
                    className={`h-2 rounded-full transition-all duration-300 ${dotClass}`}
                  />
                )
              })}
            </div>
          </div>
        )}

        {/* Results display for completed state */}
        {isComplete && stats && (
          <>
            <FigureStrip testId="solver-figures">
              <StripFigure
                value={`${satisfied}/${total}`}
                note={formatPercentage(satisfied, total)}
                label="Requests satisfied"
              />
              {stats.assignments_changed !== undefined && (
                <StripFigure value={stats.assignments_changed} label="Campers moved" />
              )}
              {stats.new_assignments !== undefined && (
                <StripFigure value={stats.new_assignments} label="New assignments" />
              )}
              <StripFigure
                value={formatTime(stats.duration_seconds ?? elapsedSeconds)}
                label="Duration"
              />
            </FigureStrip>

            <div className="border-border min-h-0 space-y-2 overflow-y-auto border-b px-5 py-3 empty:hidden">
              <RunNotices stats={stats} />
            </div>
          </>
        )}

        {isFailed && (
          <div className="min-h-0 overflow-y-auto px-5">
            <Card surface="flat" pad="3" tint="rose" testId="solver-failure">
              <StateLine tone="error">{errorMessage}</StateLine>
              {!saveFailed && !cancelled && (
                <p className={`${KIT_SMALL} mt-1`}>
                  Try using &quot;Pre-Check&quot; to identify unsatisfiable constraints.
                </p>
              )}
            </Card>
          </div>
        )}

        {/* Action button */}
        {!isInProgress && (
          <div className="px-5 py-3">
            <button onClick={onClose} className={`${KIT_BTN} w-full`}>
              {isComplete ? 'Done' : 'Close'}
            </button>
          </div>
        )}
      </div>
    </DialogFrame>,
    document.body
  )
}

// eslint-disable-next-line react-refresh/only-export-components -- Hook for managing solver progress state
export function useSolverProgress() {
  const [state, setState] = useState<SolverProgressState>({
    isOpen: false,
    phase: 'starting',
    elapsedSeconds: 0,
    timeLimit: 60,
  })

  const [startTime, setStartTime] = useState<number | null>(null)

  // Timer effect
  useEffect(() => {
    if (!startTime || !state.isOpen || state.phase === 'completed' || state.phase === 'failed') {
      return
    }

    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTime) / 1000)
      setState((prev) => ({
        ...prev,
        elapsedSeconds: elapsed,
        // Auto-advance phases based on elapsed time
        phase:
          prev.phase === 'starting' && elapsed >= 1
            ? 'loading'
            : prev.phase === 'loading' && elapsed >= 3
              ? 'searching'
              : prev.phase === 'searching' && elapsed >= Math.max(5, prev.timeLimit * 0.2)
                ? 'optimizing'
                : prev.phase === 'optimizing' && elapsed >= prev.timeLimit * 0.9
                  ? 'finalizing'
                  : prev.phase,
      }))
    }, 100)

    return () => clearInterval(interval)
  }, [startTime, state.isOpen, state.phase])

  const start = useCallback((timeLimit: number, scenarioName?: string) => {
    setStartTime(Date.now())
    setState({
      isOpen: true,
      phase: 'starting',
      elapsedSeconds: 0,
      timeLimit,
      scenarioName,
    })
  }, [])

  const setPhase = useCallback((phase: SolverPhase) => {
    setState((prev) => ({ ...prev, phase }))
  }, [])

  const complete = useCallback((stats: SolverResultStats) => {
    setState((prev) => ({
      ...prev,
      phase: 'completed',
      stats: {
        ...stats,
        duration_seconds: prev.elapsedSeconds,
      },
    }))
    setStartTime(null)
  }, [])

  const fail = useCallback((errorMessage: string, how: 'solve' | 'save' = 'solve') => {
    setState((prev) => ({
      ...prev,
      phase: 'failed',
      errorMessage,
      saveFailed: how === 'save',
    }))
    setStartTime(null)
  }, [])

  const startApplying = useCallback(() => {
    setState((prev) => ({ ...prev, phase: 'applying' }))
  }, [])

  const close = useCallback(() => {
    setState((prev) => ({ ...prev, isOpen: false }))
    setStartTime(null)
  }, [])

  return {
    state,
    start,
    setPhase,
    complete,
    fail,
    startApplying,
    close,
  }
}
