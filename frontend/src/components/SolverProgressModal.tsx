/**
 * SolverProgressModal - Beautiful solver progress and results display
 *
 * Design: "Campfire Meditation" - warm, calming progress visualization
 * that shows meaningful feedback during the optimization process.
 */

import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react'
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
import { BUTTON_LOOK } from '../kit/buttonLooks'
import { Card } from '../kit/CardSurface'
import { ErrorPanel } from '../kit/States'
import { TEXT_LOOK } from '../kit/textLooks'
import { StatTile } from '../kit/Tiles'
import { KIT_BODY, KIT_SMALL, KIT_WARN_INK, KIT_WARN_LINE } from '../kit/tokens'
import { skippedHeading } from '../services/solver'
import type { SkippedCamper } from '../types/api-generated'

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

/** Two campers staff asked to keep apart who share a cabin in the finished plan. */
export interface BrokenKeepApart {
  names: [string, string]
  cabin: string
  /** First name of the camper who gets a family request because the keep-apart gave way. */
  gaveWayFor?: string
}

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
  /** The run's cabins are on the board: not when staff said no to applying it, or while a delayed save waits. */
  saved?: boolean | undefined
  /** Campers the solver placed whose cabin could not be saved, and why. */
  skipped_campers?: SkippedCamper[] | undefined
  staff_keep_aparts_broken?: BrokenKeepApart[] | undefined
  parent_separation_yields?: ResolvedParentSeparationYield[] | undefined
  /** Campers with a family request the solver could have met, and none was. */
  campers_without_family_request?: CamperInCabin[] | undefined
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
  tone,
  title,
  why,
  lines = [],
  next,
}: {
  tone: 'rose' | 'amber'
  title: string
  why?: string
  lines?: ReactNode[]
  next?: string | false | undefined
}) {
  const ink = tone === 'rose' ? TEXT_LOOK.warnText : KIT_WARN_INK
  const body = (
    <div className={`${KIT_BODY} flex items-start gap-2.5`}>
      <AlertTriangle className={`${ink} mt-0.5 h-4 w-4 flex-shrink-0`} />
      <div className="min-w-0 flex-1">
        <b className={ink}>{title}</b>
        {why && <p className={KIT_SMALL}>{why}</p>}
        {lines.length > 0 && (
          <ul className="mt-1 space-y-1">
            {lines.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        )}
        {next && <p className={`${KIT_SMALL} mt-1`}>{next}</p>}
      </div>
    </div>
  )
  return tone === 'rose' ? (
    <Card surface="flat" pad="3" tint="rose">
      {body}
    </Card>
  ) : (
    <div className={`${KIT_WARN_LINE} p-3`}>{body}</div>
  )
}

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
          tone="amber"
          title={skippedHeading(skipped.length)}
          lines={skipped.map(({ name, reason }) => `${name}: ${reason}`)}
        />
      )}
      {keepAparts.length > 0 && (
        <Notice
          tone="rose"
          title={`${plural(keepAparts.length, 'staff keep-apart')} not kept`}
          why="No plan could meet every staff and family request, so the solver set some aside to give everyone a cabin."
          lines={keepAparts.map(({ names: [one, other], cabin, gaveWayFor }) => (
            <>
              <b>{one}</b> and <b>{other}</b>, both in {cabin}
              {gaveWayFor !== undefined && `, so ${gaveWayFor} gets a family request`}
            </>
          ))}
          next={stats.saved && 'To fix one, move a camper on the board.'}
        />
      )}
      {/* #1638 Stream C — parent "keep-apart" overridden by a parent "bunk-with". */}
      {parentYields.length > 0 && (
        <Notice
          tone="rose"
          title={`${parentYields.length} parent “do-not-bunk”${parentYields.length === 1 ? '' : 's'} overridden`}
          lines={parentYields.map(
            (y) =>
              `${y.subjectName} ↔ ${y.targetName} — placed together to honor ${y.protectedCamperName}'s only parent request; ${y.subjectName}'s parent asked to keep them apart`
          )}
        />
      )}
      {leftOut.length > 0 && (
        <Notice
          tone="amber"
          title={`${plural(leftOut.length, 'camper')} got none of their family requests`}
          lines={[
            leftOut.map(({ name, cabin }, i) => (
              <Fragment key={i}>
                {i > 0 && ', '}
                <span className="whitespace-nowrap">
                  <b>{name}</b> ({cabin})
                </span>
              </Fragment>
            )),
          ]}
        />
      )}
      {impossible > 0 && (
        <Notice
          tone="amber"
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
  const brokenKeepAparts = isComplete ? (stats?.staff_keep_aparts_broken?.length ?? 0) : 0

  let sublabel = config.sublabel
  if (isFailed && saveFailed) sublabel = 'Problem saving the results'
  if (brokenKeepAparts > 0)
    sublabel = `${stats?.saved ? 'Saved, but ' : ''}${plural(brokenKeepAparts, 'staff keep-apart')} ${brokenKeepAparts === 1 ? 'was' : 'were'} not kept.`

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
        <div className="flex items-start justify-between px-6 pt-5 pb-4">
          <div className="flex items-start gap-3">
            {brokenKeepAparts > 0 && (
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-amber-100 to-orange-100 ring-2 ring-amber-200 dark:from-amber-900/50 dark:to-orange-900/50 dark:ring-amber-800">
                <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              </div>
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
              <button
                onClick={onMinimize}
                className={BUTTON_LOOK.plainIconSm}
                aria-label="Minimize"
              >
                <Minimize2 className="text-muted-foreground h-4 w-4" />
              </button>
            )}
            {!isInProgress && (
              <button onClick={onClose} className={BUTTON_LOOK.plainIconSm} aria-label="Close">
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
            {brokenKeepAparts === 0 && (
              <div className="flex justify-center pt-4 pb-6">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-green-100 to-emerald-100 ring-4 ring-green-200 dark:from-green-900/50 dark:to-emerald-900/50 dark:ring-green-800">
                  <CheckCircle2 className="h-8 w-8 text-green-600 dark:text-green-400" />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 px-6 pb-3">
              <StatTile
                variant="metric"
                icon={Target}
                label="Requests Satisfied"
                value={`${satisfied}/${total}`}
                subtitle={formatPercentage(satisfied, total)}
              />
              <StatTile
                variant="metric"
                icon={Clock}
                label="Duration"
                value={formatTime(stats.duration_seconds ?? elapsedSeconds)}
              />
              {stats.assignments_changed !== undefined && (
                <StatTile
                  variant="metric"
                  icon={ArrowRight}
                  label="Campers Moved"
                  value={stats.assignments_changed}
                  subtitle={stats.assignments_changed === 0 ? 'No changes needed' : undefined}
                />
              )}
              {stats.new_assignments !== undefined && (
                <StatTile
                  variant="metric"
                  icon={Users}
                  label="New Assignments"
                  value={stats.new_assignments}
                />
              )}
            </div>

            <div className="min-h-0 space-y-3 overflow-y-auto px-6 pb-4">
              <RunNotices stats={stats} />
            </div>
          </>
        )}

        {isFailed && (
          <div className="min-h-0 overflow-y-auto px-6 pb-5">
            <ErrorPanel
              variant="config"
              title={errorMessage}
              action={
                !saveFailed && (
                  <p className={`${KIT_SMALL} mt-2`}>
                    Try using &quot;Pre-Check&quot; to identify unsatisfiable constraints.
                  </p>
                )
              }
            />
          </div>
        )}

        {/* Action button */}
        {!isInProgress && (
          <div className="border-border border-t px-6 pb-5">
            <button onClick={onClose} className={`${BUTTON_LOOK.lodgePrimaryLg} mt-4 w-full`}>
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
