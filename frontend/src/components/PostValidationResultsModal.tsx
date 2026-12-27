import { formatDateLook } from '../kit/dateFormats'
import { Suspense, useCallback, useMemo, useState } from 'react'
import {
  BUNK_LEVEL_ISSUE_TYPES,
  SUPPRESSED_ISSUE_TYPES,
  extractBunkName,
  type PostCheckIssue,
  ISSUE_SEVERITY,
  COHORT_SEVERITY,
  type Severity,
} from './issueClassifier'
import { formatBunkIssueDetail } from '../utils/validationIssueFormatter'
import {
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Users,
  Check,
  Star,
  Sparkles,
  TrendingUp,
  Activity,
  ExternalLink,
} from 'lucide-react'
import { useNavigate, useLocation } from 'react-router'
import { keepSeason } from '../utils/programUrls'
import { sessionNameToUrl } from '../utils/sessionUtils'
import toast from '../kit/toast'
import { Modal } from '../kit/Modal'
import { placedByAreaRows } from '../utils/placedByArea'
import { TrackBar } from '../kit/charts/Bars'
import { LazyPdfExportButton } from './PdfExport/LazyPdfExportButton'
import { formatSourceField } from '../utils/formatSourceField'
import { LazyCamperDetailsPanel } from './impossibility/LazyCamperDetailsPanel'
import { friendlyReasonLabel, REASON_SEVERITY } from './impossibility/reasonHints'
import { buildFamilyRows, type FamilyCohort, type FamilyRowData } from './PdfExport/familyRows'

import { ErrorBoundary } from './ErrorBoundary'
import type { ImpossibilityReport, ValidationStatistics } from '../services/solver'
import { BunkRequestProvider } from '../providers/BunkRequestProvider'
import { useAuth } from '../contexts/AuthContext'
import { getLogoPath } from '../config/branding'
import { EmptyPanel, ErrorPanel, StateLine } from '../kit/States'
import type { ChipTone } from '../kit/chipLooks'
import { Chip } from '../kit/Chip'
import { BUTTON_LOOK } from '../kit/buttonLooks'
import { KIT_BTN, KIT_BTN2, KIT_GLYPH_BTN } from '../kit/tokens'

export interface ValidationResults {
  statistics: ValidationStatistics
  issues: PostCheckIssue[]
  validated_at: string
}

interface PostValidationResultsModalProps {
  isOpen: boolean
  onClose: () => void
  results: ValidationResults
  scenarioId?: string | undefined
  /**
   * CampMinder session id. Required so the click-through CamperDetailsPanel
   * can mount inside a session-scoped BunkRequestProvider — SessionHeader
   * (where the Check-Bunking button lives) sits outside SessionView's
   * provider tree.
   */
  sessionCmId: number
  /**
   * Impossibility data from the most recent pre-check. Optional — when absent
   * (e.g., user opened post-check without pre-checking first), the section is
   * simply hidden. Impossibility is an input-feasibility property and is the
   * same regardless of solver assignments, so showing the pre-check report
   * here closes the loop on "we got 100% — who didn't get fulfilled?"
   */
  impossibilityReport?: ImpossibilityReport | undefined
  /**
   * True when the pre-check fetch failed. Surfaces a small notice in lieu of
   * the impossibility section so users don't mistake "fetch failed" for "no
   * impossibilities."
   */
  preCheckError?: boolean | undefined
  /**
   * Human-readable session name for the PDF export filename and header.
   * Falls back to the sessionCmId string when not provided.
   */
  sessionName?: string | undefined
  /**
   * Camp year for the PDF export filename and header.
   */
  year?: number | undefined
  /**
   * True while a background refetch of the post-check results is in flight
   * (e.g. after a drag-drop or approve/decline invalidation while the modal is
   * open). Surfaces a small "Updating…" indicator so the stale numbers on
   * screen aren't mistaken for the refreshed result. #1607 / #1608.
   */
  isRefreshing?: boolean | undefined
}

/**
 * Props for PostCheckContents — the pure-presentational body that renders
 * post-check results without any modal chrome.  Both the modal wrapper and
 * the /post-check/popout route consume this component.
 */
export interface PostCheckContentsProps {
  results: ValidationResults
  scenarioId?: string | undefined
  sessionCmId: number
  impossibilityReport?: ImpossibilityReport | undefined
  preCheckError?: boolean | undefined
  /** Required, so the separate window can't leave them out again: they name the PDF and pick the season it reads. */
  sessionName: string
  year: number
  /** See PostValidationResultsModalProps.isRefreshing. */
  isRefreshing?: boolean | undefined
  /**
   * When true, hides the "Close" button in the footer action area.
   * Used by the popout route where there's no modal to dismiss.
   */
  hideCloseButton?: boolean | undefined
  /** Called when the user clicks the close/done button. Omit in popout mode. */
  onClose?: (() => void) | undefined
}

// Parse issue into structured display data
interface ParsedIssue {
  primary: string
  secondary?: string
  badge?: string
  badgeColor?: 'red' | 'amber' | 'muted'
  // For grade ratio - show all grades with counts
  gradeRatio?: {
    grades: Array<{ grade: number; count: number }>
    total: number
  }
}

// eslint-disable-next-line react-refresh/only-export-components -- Utility function exported for testing
export function parseIssueMessage(issue: PostCheckIssue): ParsedIssue {
  const msg = issue.message

  // Handle unsatisfied request messages
  const unsatMatch = msg.match(/Request from (.+?) to (?:bunk with|avoid) (.+?) not satisfied/i)
  if (unsatMatch?.[1] && unsatMatch[2]) {
    const requester = unsatMatch[1].replace(/\s*\(\d+\)$/, '').trim()
    const requested = unsatMatch[2].replace(/\s*\(\d+\)$/, '').trim()
    return { primary: requester, secondary: requested }
  }

  // No birthdate: the camper and their cabin (ISSUE_TYPE_NOTES says what to do)
  if (issue.type === 'missing_birthdate' && issue.details) {
    const d = issue.details as { person_name: string; bunk_name: string | null }
    return { primary: d.person_name, secondary: d.bunk_name ?? 'not in a cabin' }
  }

  // Handle capacity exceeded
  const capacityMatch = msg.match(/Bunk (.+?) is over capacity.*?(\d+).*?(\d+)/i)
  if (capacityMatch?.[1]) {
    const over =
      capacityMatch[2] && capacityMatch[3]
        ? parseInt(capacityMatch[2]) - parseInt(capacityMatch[3])
        : null
    return {
      primary: capacityMatch[1],
      badge: over ? `+${over}` : 'over',
      badgeColor: 'red',
    }
  }

  // Handle unassigned campers
  const unassignedMatch = msg.match(/(.+?) is not assigned to any bunk/i)
  if (unassignedMatch?.[1]) {
    const name = unassignedMatch[1].replace(/\s*\(\d+\)$/, '').trim()
    return { primary: name, badge: 'no bunk', badgeColor: 'red' }
  }

  // Handle level regression messages
  const regressionMatch = msg.match(
    /(.+?) was in (.+?) last year but is now in (.+?) \(regression of (\d+) level/i
  )
  if (regressionMatch?.[1] && regressionMatch[2] && regressionMatch[3] && regressionMatch[4]) {
    const name = regressionMatch[1].replace(/\s*\(\d+\)$/, '').trim()
    return {
      primary: name,
      secondary: `${regressionMatch[2]} → ${regressionMatch[3]}`,
      badge: `−${regressionMatch[4]}`,
      badgeColor: 'amber',
    }
  }

  // Handle age flow inversion messages
  const ageFlowMatch = msg.match(
    /(.+?) \(avg age ([\d.]+)\) has older campers than (.+?) \(avg age ([\d.]+)\)/i
  )
  if (ageFlowMatch?.[1] && ageFlowMatch[2] && ageFlowMatch[3] && ageFlowMatch[4]) {
    return {
      primary: `${ageFlowMatch[1]} > ${ageFlowMatch[3]}`,
      badge: `${ageFlowMatch[2]} vs ${ageFlowMatch[4]}`,
      badgeColor: 'amber',
    }
  }

  // Handle isolation risk messages
  const isolationMatch = msg.match(/(.+?) has (\d+) connected friends \+ (\d+) isolated camper/i)
  if (isolationMatch?.[1] && isolationMatch[2] && isolationMatch[3]) {
    return {
      primary: isolationMatch[1],
      secondary: `${isolationMatch[2]} friends`,
      badge: `${isolationMatch[3]} alone`,
      badgeColor: 'amber',
    }
  }

  // Handle grade ratio warning messages - use all_grades for full breakdown
  // "Bunk B-6 has 75.0% of campers from grade 5 (exceeds 67% limit)"
  if (issue.type === 'grade_ratio_warning' && issue.details) {
    const d = issue.details as {
      bunk_name?: string
      total?: number
      all_grades?: Record<string, number> // { "7": 9, "6": 3 }
    }
    if (d.bunk_name && d.total !== undefined && d.all_grades) {
      // Convert all_grades object to sorted array (already sorted by count desc from backend)
      const grades = Object.entries(d.all_grades).map(([g, c]) => ({
        grade: parseInt(g, 10),
        count: c,
      }))
      return {
        primary: d.bunk_name,
        gradeRatio: { grades, total: d.total },
      }
    }
  }
  // Fallback regex for grade ratio if details not available
  const gradeRatioMatch = msg.match(/Bunk (.+?) has ([\d.]+)% of campers from grade (\d+)/i)
  if (gradeRatioMatch?.[1] && gradeRatioMatch[2] && gradeRatioMatch[3]) {
    const percentage = parseFloat(gradeRatioMatch[2])
    const grade = parseInt(gradeRatioMatch[3], 10)
    const estimatedTotal = 12
    const estimatedCount = Math.round((percentage / 100) * estimatedTotal)
    return {
      primary: gradeRatioMatch[1],
      gradeRatio: {
        grades: [
          { grade, count: estimatedCount },
          { grade: grade - 1, count: estimatedTotal - estimatedCount },
        ],
        total: estimatedTotal,
      },
    }
  }

  // Handle grade spread warning messages
  // "Bunk B-5 has too many different grades (4 grades, max allowed: 3)"
  const gradeSpreadMatch = msg.match(
    /Bunk (.+?) has too many different grades \((\d+) grades?, max.*?(\d+)\)/i
  )
  if (gradeSpreadMatch?.[1] && gradeSpreadMatch[2] && gradeSpreadMatch[3]) {
    return {
      primary: gradeSpreadMatch[1],
      badge: `${gradeSpreadMatch[2]}/${gradeSpreadMatch[3]} grades`,
      badgeColor: 'amber',
    }
  }

  // Handle grade adjacency warning messages
  // "Bunk B-5 has non-adjacent grades [2, 4] (missing grade 3)"
  const gradeAdjMatch = msg.match(/Bunk (.+?) has non-adjacent grades.*missing grades? (.+?)\)/i)
  if (gradeAdjMatch?.[1] && gradeAdjMatch[2]) {
    return {
      primary: gradeAdjMatch[1],
      badge: `gap: gr ${gradeAdjMatch[2]}`,
      badgeColor: 'amber',
    }
  }

  // Handle unsatisfied request summary messages (two variants with identical display)
  const unsatisfiedPatterns = [
    /(\d+) campers? have bunking requests but none were satisfied/i,
    /(\d+) campers? have valid requests but NONE are satisfied/i,
  ]
  for (const pattern of unsatisfiedPatterns) {
    const match = msg.match(pattern)
    if (match?.[1]) {
      const count = parseInt(match[1])
      return {
        primary: `${count} camper${count !== 1 ? 's' : ''}`,
        badge: '0 satisfied',
        badgeColor: 'red' as const,
      }
    }
  }

  // Handle negative request violated messages
  const negReqMatch = msg.match(/(\d+) 'not bunk with' request\(s\) violated/i)
  if (negReqMatch?.[1]) {
    return {
      primary: `${negReqMatch[1]} "avoid" request${parseInt(negReqMatch[1]) > 1 ? 's' : ''}`,
      badge: 'violated',
      badgeColor: 'red',
    }
  }

  // Fallback - clean up the message
  const cleaned = msg.replace(/\s*\(\d+\)/g, '').replace(/camper \d+/g, 'a camper')
  return {
    primary: cleaned.length > 40 ? cleaned.slice(0, 37) + '...' : cleaned,
  }
}

// Get a human-readable label for issue types
// eslint-disable-next-line react-refresh/only-export-components -- Utility function exported for testing
export function getIssueTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    unsatisfied_request: 'Unfulfilled Requests',
    capacity_exceeded: 'Over Capacity',
    age_spread: 'Age Spread Issues',
    grade_imbalance: 'Grade Imbalance',
    unassigned_camper: 'Unassigned Campers',
    conflicting_request: 'Conflicting Requests',
    level_regression: 'Level Regression',
    missing_birthdate: 'No Birthdate',
    age_flow_inversion: 'Age Flow Issues',
    isolation_risk: 'Isolation Risk',
    no_requests_satisfied: 'No Requests Met',
    negative_request_violated: 'Separation Violated',
    campers_with_unsatisfied_valid_requests: 'Unsatisfied Requests',
  }
  return labels[type] ?? type.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())
}

// One line under a group's heading, for a type whose rows can't say what to do about it
const ISSUE_TYPE_NOTES: Record<string, string> = {
  missing_birthdate: 'Add it in CampMinder. Until then, the age checks leave them out.',
}

// Satisfaction ring component - the visual centerpiece
function SatisfactionRing({ rate, size = 120 }: { rate: number; size?: number }) {
  const percentage = Math.round(rate * 100)
  const radius = (size - 12) / 2
  const circumference = 2 * Math.PI * radius
  const strokeDashoffset = circumference - rate * circumference

  // Color based on satisfaction rate
  const getColor = () => {
    if (rate >= 0.8)
      return {
        stroke: 'stroke-forest-500',
        text: 'text-forest-600 dark:text-forest-300',
        bg: 'bg-forest-500',
      }
    if (rate >= 0.6)
      return {
        stroke: 'stroke-amber-500',
        text: 'text-amber-600 dark:text-amber-400',
        bg: 'bg-amber-500',
      }
    return { stroke: 'stroke-red-500', text: 'text-red-600 dark:text-red-400', bg: 'bg-red-500' }
  }

  const colors = getColor()

  return (
    <div className="relative inline-flex items-center justify-center">
      <svg width={size} height={size} className="-rotate-90 transform">
        {/* Background circle */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="10"
          className="text-muted/30"
        />
        {/* Progress circle */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth="10"
          strokeLinecap="round"
          className={`${colors.stroke} transition-all duration-1000 ease-out`}
          style={{
            strokeDasharray: circumference,
            strokeDashoffset: strokeDashoffset,
          }}
        />
      </svg>
      {/* Center content */}
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`font-display text-3xl font-bold ${colors.text}`}>{percentage}%</span>
        <span className="text-muted-foreground text-xs">satisfied</span>
      </div>
    </div>
  )
}

// Grade colors for visual distinction
const GRADE_COLORS = [
  'bg-amber-500', // dominant (first)
  'bg-sky-400', // second
  'bg-emerald-400', // third
  'bg-violet-400', // fourth
  'bg-rose-400', // fifth+
]

// Fixed display order for "Details by request source" collapsible.
// Iteration order must be stable and independent of per-field totals.
const SOURCE_FIELD_ORDER = [
  'share_bunk_with',
  'do_not_share_with',
  'bunking_notes',
  'internal_notes',
  'socialize_with',
] as const

// Mini segmented grade bar component
function GradeRatioBar({ ratio }: { ratio: NonNullable<ParsedIssue['gradeRatio']> }) {
  // Format grade as ordinal (5 -> 5th, 2 -> 2nd, etc.)
  const ordinal = (n: number): string => {
    const s = ['th', 'st', 'nd', 'rd'] as const
    const v = n % 100
    return n + (s[(v - 20) % 10] ?? s[v] ?? s[0])
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      {/* Segmented progress bar */}
      <div className="bg-muted/30 flex h-2.5 flex-1 overflow-hidden rounded-full">
        {ratio.grades.map((g, i) => {
          const pct = (g.count / ratio.total) * 100
          return (
            <div
              key={g.grade}
              className={`h-full ${GRADE_COLORS[Math.min(i, GRADE_COLORS.length - 1)]} ${i === 0 ? 'rounded-l-full' : ''} ${i === ratio.grades.length - 1 ? 'rounded-r-full' : ''}`}
              style={{ width: `${pct}%` }}
            />
          )
        })}
      </div>
      {/* Grade labels with counts */}
      <div className="flex shrink-0 items-center gap-3">
        {ratio.grades.map((g, i) => (
          <span key={g.grade} className="flex items-center gap-1 text-sm">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${GRADE_COLORS[Math.min(i, GRADE_COLORS.length - 1)]}`}
            />
            <span
              className={`w-5 text-right font-semibold tabular-nums ${i === 0 ? 'text-foreground' : 'text-foreground/70'}`}
            >
              {g.count}
            </span>
            <span className="text-muted-foreground text-xs">{ordinal(g.grade)}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

// Single issue item with visual structure
function IssueItem({ issue }: { issue: PostCheckIssue }) {
  const parsed = parseIssueMessage(issue)

  const badgeTone = (): ChipTone => {
    switch (parsed.badgeColor) {
      case 'red':
        return 'red'
      case 'amber':
        return 'amber'
      default:
        return 'stone'
    }
  }

  // Special rendering for grade ratio
  if (parsed.gradeRatio) {
    return (
      <div className="flex items-center gap-3 px-3 py-2">
        <span className="text-foreground w-12 shrink-0 text-sm font-medium">{parsed.primary}</span>
        <GradeRatioBar ratio={parsed.gradeRatio} />
      </div>
    )
  }

  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="text-foreground truncate text-sm font-medium">{parsed.primary}</span>
        {parsed.secondary && (
          <>
            <span className="text-muted-foreground text-xs">→</span>
            <span className="text-foreground/70 truncate text-sm">{parsed.secondary}</span>
          </>
        )}
      </div>
      {parsed.badge && (
        <Chip shape="mark" tone={badgeTone()}>
          {parsed.badge}
        </Chip>
      )}
    </div>
  )
}

// PostCheckIssue group component with expand/collapse
function IssueGroup({
  type,
  issues,
  severity,
}: {
  type: string
  issues: PostCheckIssue[]
  severity: string
}) {
  const [isExpanded, setIsExpanded] = useState(issues.length <= 3)

  const getSeverityStyles = () => {
    switch (severity) {
      case 'error':
        return {
          bg: 'bg-red-500/8',
          border: 'border-red-500/20',
          icon: 'text-red-500',
          badgeTone: 'red' as ChipTone,
        }
      case 'warning':
        return {
          bg: 'bg-amber-500/8',
          border: 'border-amber-500/20',
          icon: 'text-amber-500',
          badgeTone: 'amber' as ChipTone,
        }
      default:
        return {
          bg: 'bg-forest-500/8',
          border: 'border-forest-500/20',
          icon: 'text-forest-500',
          badgeTone: 'ok' as ChipTone,
        }
    }
  }

  const styles = getSeverityStyles()
  const severityIcons = {
    error: AlertTriangle,
    warning: AlertCircle,
    info: Activity,
  } as const
  const Icon = severityIcons[severity as keyof typeof severityIcons] ?? Activity

  return (
    <div className={`rounded-xl border ${styles.border} overflow-hidden`}>
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className={`flex w-full items-center justify-between px-3 py-2.5 ${styles.bg} transition-opacity hover:opacity-80`}
      >
        <div className="flex items-center gap-2">
          <Icon className={`h-4 w-4 ${styles.icon}`} />
          <span className="text-foreground text-sm font-medium">{getIssueTypeLabel(type)}</span>
          <Chip shape="pill" tone={styles.badgeTone}>
            {issues.length}
          </Chip>
        </div>
        {isExpanded ? (
          <ChevronUp className="text-muted-foreground h-4 w-4" />
        ) : (
          <ChevronDown className="text-muted-foreground h-4 w-4" />
        )}
      </button>

      {isExpanded && (
        <div className={`${styles.bg} border-t ${styles.border} max-h-40 overflow-y-auto`}>
          {ISSUE_TYPE_NOTES[type] && (
            <p className="text-muted-foreground px-3 pt-2 text-xs">{ISSUE_TYPE_NOTES[type]}</p>
          )}
          <div className="divide-border/30 divide-y">
            {issues.map((issue, idx) => (
              <IssueItem key={idx} issue={issue} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

const COHORT_TONE = {
  got_nothing: 'red',
  violated: 'amber',
  priority_unmet: 'pink',
  sacrificed_mp: 'orange',
  impossible_request: 'purple',
} as const satisfies Record<string, ChipTone>

const COHORT_LABELS = {
  got_nothing: 'Got nothing',
  violated: 'Not-bunk-with violated',
  priority_unmet: 'Priority unmet',
  sacrificed_mp: 'Request dropped',
  impossible_request: "Request can't be placed",
} as const

function CohortPill({ cohort }: { cohort: FamilyCohort }) {
  return (
    <Chip shape="pill" tone={COHORT_TONE[cohort]}>
      {COHORT_LABELS[cohort]}
    </Chip>
  )
}

interface FamilyRow {
  key: string
  name: string
  cm_id: string
  grade: number
  gender: string
  cohort: FamilyCohort
  sessions: string[]
  subRows: Array<{ session: string; detail: React.ReactNode }>
}

/**
 * PostCheckContents — the presentational body of the post-check results.
 *
 * Renders the satisfaction ring, KPI tiles, families-to-contact list, bunk
 * issue groups, and the collapsible details section.  Intentionally has no
 * modal chrome (no overlay, no close button unless `onClose` is provided).
 *
 * Consumed by:
 *  - PostValidationResultsModal (wraps in <Modal> + adds close/done button)
 *  - /post-check/popout route (renders bare, full-page)
 */
export function PostCheckContents({
  results,
  scenarioId,
  sessionCmId,
  impossibilityReport,
  preCheckError = false,
  sessionName,
  year,
  isRefreshing = false,
  hideCloseButton = false,
  onClose,
}: PostCheckContentsProps) {
  const { user } = useAuth()
  const plannerName = (user?.['name'] as string | undefined) || 'Camp Staff'
  const navigate = useNavigate()
  const location = useLocation()
  const isPopoutRoute = location.pathname.endsWith('/post-check')

  const handlePopout = useCallback(() => {
    const seg = sessionNameToUrl(sessionName)
    const path = scenarioId
      ? `/session/${seg}/post-check?scenario=${scenarioId}`
      : `/session/${seg}/post-check`
    const url = keepSeason(path, location.search)
    const win = window.open(url, 'post-check', 'width=512,height=900')
    if (!win) {
      toast.error(
        'Popup blocked — opening in this tab. Allow popups for this site to use the popout.'
      )
      void navigate(url)
    }
  }, [sessionName, scenarioId, location.search, navigate])

  const [showDetails, setShowDetails] = useState(false)
  const [selectedCamperId, setSelectedCamperId] = useState<string | null>(null)

  const handleCamperClick = useCallback(
    (cmId: string) => {
      if (isPopoutRoute) {
        const url = keepSeason(`/camper/${cmId}/popout?session=${sessionCmId}`, location.search)
        // Match the slide-in panel width (w-[28rem] = 448px). Offset the new
        // window just to the right of THIS popout so it doesn't cover it
        // (best-effort; browsers may clamp position).
        const left = window.screenX + window.outerWidth + 10
        const top = window.screenY
        const win = window.open(
          url,
          `camper-${cmId}`,
          `width=448,height=900,left=${left},top=${top}`
        )
        if (!win) {
          toast.error(
            'Popup blocked — opening in this tab. Allow popups for this site to use the popout.'
          )
          void navigate(url)
        }
      } else {
        setSelectedCamperId(cmId)
      }
    },
    [isPopoutRoute, sessionCmId, location.search, navigate]
  )
  // Need to compute these even when modal is closed since Modal might render conditionally
  const statistics = results.statistics
  const placedRows = placedByAreaRows(statistics)
  // Memoize issues to prevent dependency array changes on every render
  const issues = useMemo(() => results.issues, [results.issues])
  const parentTotal = statistics.material_parent_requests ?? 0
  // When parent requests exist, use parent satisfaction as the primary signal;
  // fall back to all-up rate for staff-only sessions without parent requests.
  const satisfactionRate =
    parentTotal > 0
      ? (statistics.material_parent_request_satisfaction_rate ?? 0)
      : statistics.request_satisfaction_rate
  const PARENT_SATISFACTION_TARGET = 0.85

  // Residual issues: neither bunk-level nor suppressed (surfaced in dedicated sections).
  const otherIssues = useMemo(
    () =>
      issues.filter(
        (i) => !SUPPRESSED_ISSUE_TYPES.has(i.type) && !BUNK_LEVEL_ISSUE_TYPES.has(i.type)
      ),
    [issues]
  )
  const groupedOtherIssues = useMemo(() => {
    const byType = new Map<string, { issues: PostCheckIssue[]; severity: string }>()
    for (const issue of otherIssues) {
      const existing = byType.get(issue.type)
      if (existing) existing.issues.push(issue)
      else byType.set(issue.type, { issues: [issue], severity: issue.severity })
    }
    return [...byType.entries()]
  }, [otherIssues])

  // Unified "Families to contact" list — combines all three contact-action cohorts:
  // got_nothing (entirely-impossible MP campers), violated (not-bunk-with violations),
  // and priority_unmet (priority-flagged requests that didn't land). Sorted grade-first.
  // Sort/filter logic lives in PdfExport/familyRows.ts (shared with PDF export).
  // Modal re-decorates string sub-row detail into JSX for richer inline formatting.
  // baseRows holds the pre-decorated FamilyRowData for severity computation.
  const baseRows: FamilyRowData[] = useMemo(() => {
    const safeReport = impossibilityReport ?? {
      mp_campers_entirely_impossible: [],
      flat: [],
      by_reason: {},
      total_impossible: 0,
      affected_campers: 0,
    }
    return buildFamilyRows(statistics, safeReport)
  }, [statistics, impossibilityReport])

  const familyRows: FamilyRow[] = useMemo(() => {
    return baseRows.map((r) => {
      const decoratedSubRows = r.subRows.map((sub) => {
        let detail: React.ReactNode
        if (r.cohort === 'got_nothing') {
          detail = sub.honoredInPlan ? (
            <span>
              Met by same age cabin{' '}
              {sub.bunkName && <span className="font-mono text-xs">{sub.bunkName}</span>}
            </span>
          ) : (
            <span>
              All requests impossible ·{' '}
              {(sub.reasonCodes ?? []).map(friendlyReasonLabel).join(', ')}
            </span>
          )
        } else if (r.cohort === 'violated') {
          detail = sub.targetName ? (
            <span>
              Placed with {sub.targetName} in{' '}
              <span className="font-mono text-xs">{sub.bunkName}</span>
            </span>
          ) : (
            <span>{sub.detail}</span>
          )
        } else if (r.cohort === 'sacrificed_mp') {
          // When the camper was placed in a same-age cabin that honored the request,
          // surface the positive "met by same age cabin" text instead of the unmet detail.
          detail = sub.honoredInPlan ? (
            <span>
              Met by same age cabin{' '}
              {sub.bunkName && <span className="font-mono text-xs">{sub.bunkName}</span>}
            </span>
          ) : (
            // Render the pre-built detail string from familyRows (already human-readable).
            <span>{sub.detail}</span>
          )
        } else {
          detail = sub.targetName ? (
            <span>
              Wanted {sub.targetName} ·{' '}
              <em className="dark:text-muted-foreground text-stone-500">
                &ldquo;{sub.rawText}&rdquo;
              </em>
            </span>
          ) : (
            <span>{sub.detail}</span>
          )
        }
        return { session: sub.session, detail }
      })
      return { ...r, subRows: decoratedSubRows }
    })
  }, [baseRows])

  const errorCount = issues.filter((i) => i.severity === 'error').length

  // Per-row severity: impossible_request rows are keyed by their first reason code;
  // all other cohorts map to COHORT_SEVERITY (all currently 'red').
  // Uses baseRows (pre-decoration) to preserve reasonCodes on sub-rows.
  const rowSeverity = (row: FamilyRowData): Severity =>
    row.cohort === 'impossible_request'
      ? (REASON_SEVERITY[
          (row.subRows[0]?.reasonCodes?.[0] ?? '') as keyof typeof REASON_SEVERITY
        ] ?? 'amber')
      : (COHORT_SEVERITY[row.cohort] ?? 'red')

  // "Cabins to review" is fundamentally PER-BUNK: one row per bunk. We group all
  // cabin-composition issues by bunk name, then derive each bunk's severity (red if
  // ANY of its issues is red per ISSUE_SEVERITY, else amber) and sort red-bunks-first
  // (alphabetical tiebreak). The headline cabin count is the number of distinct bunks,
  // so it always equals the number of rendered rows.
  const bunkLevelIssues = useMemo(
    () => issues.filter((i) => BUNK_LEVEL_ISSUE_TYPES.has(i.type)),
    [issues]
  )
  const issuesByBunk = useMemo(() => {
    const map = new Map<string, typeof bunkLevelIssues>()
    for (const issue of bunkLevelIssues) {
      const bunk = extractBunkName(issue)
      const arr = map.get(bunk) ?? []
      arr.push(issue)
      map.set(bunk, arr)
    }
    // Per-bunk severity: red if any issue in the bunk is red.
    return [...map.entries()]
      .map(([bunkName, bunkIssues]) => {
        const severity: Severity = bunkIssues.some((i) => ISSUE_SEVERITY[i.type] === 'red')
          ? 'red'
          : 'amber'
        return { bunkName, bunkIssues, severity }
      })
      .sort((a, b) =>
        a.severity === b.severity
          ? a.bunkName.localeCompare(b.bunkName)
          : a.severity === 'red'
            ? -1
            : 1
      )
  }, [bunkLevelIssues])

  // familyCount and severity computations use baseRows (pre-decoration) so reasonCodes
  // on sub-rows are available for impossible_request severity keying.
  const familyCount = new Set(baseRows.map((r) => r.cm_id)).size
  // Pre-compute row severity keyed by row.key for O(1) JSX lookup.
  const rowSeverityMap = useMemo(
    () => new Map(baseRows.map((r) => [r.key, rowSeverity(r)])),
    [baseRows]
  )
  // Cabin count is the number of distinct bunks (one rendered row each), NOT the
  // raw issue count — a bunk with two issues is still "1 cabin to review".
  const cabinCount = issuesByBunk.length
  const hiddenMetBySameAge = (statistics.mp_campers_entirely_impossible ?? []).filter(
    (c) => c.fully_honored
  ).length
  const hiddenNoRequests = statistics.campers_with_no_requests ?? 0
  // Honest-footer copy: both hidden-as-non-issue categories, joined with "·".
  const anyHidden = hiddenMetBySameAge > 0 || hiddenNoRequests > 0
  const hiddenFooterText = [
    hiddenNoRequests > 0 ? `${hiddenNoRequests} with no requests` : null,
    hiddenMetBySameAge > 0 ? `${hiddenMetBySameAge} met by same-age cabin` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  // Family rows render red-before-amber. buildFamilyRows already grade/name-sorted,
  // and Array#sort is stable, so equal-severity rows preserve that order.
  const sortedFamilyRows = useMemo(
    () =>
      [...familyRows].sort((a, b) => {
        const sa = (rowSeverityMap.get(a.key) ?? 'red') === 'red' ? 0 : 1
        const sb = (rowSeverityMap.get(b.key) ?? 'red') === 'red' ? 0 : 1
        return sa - sb
      }),
    [familyRows, rowSeverityMap]
  )

  const getOverallStatus = () => {
    // Action-split sub-label: families to contact + cabins to review counts.
    const redFamilies = baseRows.filter((r) => rowSeverityMap.get(r.key) === 'red').length
    // Count BUNKS with ≥1 red issue (matches the per-bunk row model), not red issues.
    const redCabins = issuesByBunk.filter((b) => b.severity === 'red').length
    const redTotal = redFamilies + redCabins
    const totalActionable = familyCount + cabinCount

    const sublabelParts = [
      familyCount > 0
        ? `${familyCount} ${familyCount === 1 ? 'family' : 'families'} to contact`
        : null,
      cabinCount > 0 ? `${cabinCount} ${cabinCount === 1 ? 'cabin' : 'cabins'} to review` : null,
    ].filter(Boolean) as string[]
    const sublabel = totalActionable === 0 ? 'Nothing to review' : sublabelParts.join(' · ')

    // Headline label and icon driven by red-severity action count, then total actionable,
    // then satisfaction tier (only reached when nothing to review at all).
    if (redTotal > 0) {
      return {
        label: 'Needs attention',
        sublabel,
        icon: AlertTriangle,
        gradient: 'from-red-500/15 to-red-400/5',
        iconBg: 'bg-red-500 text-white shadow-lg shadow-red-500/30',
      }
    }
    if (totalActionable > 0) {
      return {
        label: 'Looks good',
        sublabel,
        icon: AlertCircle,
        gradient: 'from-amber-500/15 to-amber-400/5',
        iconBg: 'bg-amber-500 text-white shadow-lg shadow-amber-500/30',
      }
    }
    // Nothing actionable — use satisfaction tier to set the tone (ring already shows %).
    if (satisfactionRate >= PARENT_SATISFACTION_TARGET && errorCount === 0) {
      return {
        label: 'Excellent!',
        sublabel: 'Bunking looks great',
        icon: Sparkles,
        gradient: 'from-forest-500/10 to-forest-400/5',
        iconBg: 'bg-forest-500 text-white shadow-lg shadow-forest-500/30',
      }
    }
    if (satisfactionRate >= 0.7 && errorCount === 0) {
      return {
        label: 'Looking Good',
        sublabel: `${Math.round(satisfactionRate * 100)}% requests satisfied`,
        icon: CheckCircle2,
        gradient: 'from-forest-500/10 to-forest-400/5',
        iconBg: 'bg-forest-500 text-white shadow-lg shadow-forest-500/30',
      }
    }
    // Low satisfaction but nothing actionable surfaced — show "no issues" message.
    return {
      label: satisfactionRate >= 0.5 ? 'Needs Attention' : 'Needs Work',
      sublabel,
      icon: satisfactionRate >= 0.5 ? AlertCircle : AlertTriangle,
      gradient:
        satisfactionRate >= 0.5
          ? 'from-amber-500/15 to-amber-400/5'
          : 'from-red-500/15 to-red-400/5',
      iconBg:
        satisfactionRate >= 0.5
          ? 'bg-amber-500 text-white shadow-lg shadow-amber-500/30'
          : 'bg-red-500 text-white shadow-lg shadow-red-500/30',
    }
  }

  const status = getOverallStatus()
  const StatusIcon = status.icon

  return (
    <>
      <div
        className={`postcheck-surface flex flex-col ${isPopoutRoute ? 'h-screen' : 'max-h-[calc(90vh-2rem)]'}`}
      >
        {/* Header band — status icon + label (shrink-0 so it never scrolls away) */}
        <div
          className={`bg-card relative flex shrink-0 items-center gap-3 bg-gradient-to-r py-4 pr-4 pl-5 ${status.gradient}`}
        >
          <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${status.iconBg}`}>
            <StatusIcon className="h-5 w-5" />
          </div>
          <div className="flex-1 pr-24">
            <h2 className="font-display text-foreground text-lg leading-tight font-bold">
              {status.label}
            </h2>
            <p className="text-muted-foreground text-sm">
              {status.sublabel}
              {scenarioId && <span className="ml-1 opacity-70">(Draft)</span>}
            </p>
            {isRefreshing && (
              <StateLine loading small as="div" testId="postcheck-refreshing">
                Updating…
              </StateLine>
            )}
          </div>
          {!isPopoutRoute && (
            <button
              type="button"
              onClick={handlePopout}
              aria-label="Open in popout"
              title="Open this view in a separate window"
              className={`${KIT_GLYPH_BTN} absolute top-[21px] right-14`}
            >
              <ExternalLink className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Scrollable body — everything between header and footer */}
        <div className="flex-1 overflow-y-auto">
          {/* Satisfaction Ring + Quick Stats */}
          <div className="border-border/50 flex items-center gap-6 border-b px-5 py-5">
            {/* Ring */}
            <SatisfactionRing rate={satisfactionRate} size={100} />

            {/* Stats grid — 3 positive coverage tiles */}
            <div className="grid flex-1 grid-cols-2 gap-3">
              {/* Tile 1: got ≥1 request */}
              <div className="flex items-center gap-2">
                <div className="bg-forest-500/10 flex h-8 w-8 items-center justify-center rounded-lg">
                  <Check className="text-forest-600 dark:text-forest-300 h-4 w-4" />
                </div>
                <div>
                  <p className="text-foreground text-lg leading-tight font-semibold">
                    {statistics.mp_campers_with_at_least_one_satisfied ?? 0}/
                    {statistics.mp_campers_total ?? 0}
                  </p>
                  <p className="text-muted-foreground text-xs">got ≥1 request</p>
                </div>
              </div>

              {/* Tile 2: got all requests */}
              <div className="flex items-center gap-2">
                <div className="bg-forest-500/10 flex h-8 w-8 items-center justify-center rounded-lg">
                  <Star className="text-forest-600 dark:text-forest-300 h-4 w-4" />
                </div>
                <div>
                  <p className="text-foreground text-lg leading-tight font-semibold">
                    {statistics.mp_campers_with_all_satisfied ?? 0}/
                    {statistics.mp_campers_total ?? 0}
                  </p>
                  <p className="text-muted-foreground text-xs">got all requests</p>
                </div>
              </div>

              {/* Tile 3: assigned */}
              <div className="flex items-center gap-2">
                <div className="bg-forest-500/10 flex h-8 w-8 items-center justify-center rounded-lg">
                  <Users className="text-forest-600 dark:text-forest-300 h-4 w-4" />
                </div>
                <div>
                  <p className="text-foreground text-lg leading-tight font-semibold">
                    {statistics.assigned_campers}/{statistics.total_campers}
                  </p>
                  <p className="text-muted-foreground text-xs">assigned</p>
                </div>
              </div>
            </div>
          </div>

          {/* TG-9: "Families to contact" — unified action list consolidating:
          - Cohort A: entirely-impossible MP campers (got nothing)
          - Cohort B: not-bunk-with violations (families to call)
          - Cohort C: priority-flagged requests that didn't land
          All rows sorted grade-first, name tiebreak. */}
          {familyRows.length > 0 && (
            <div className="px-5 pt-4">
              <div className="rounded-xl border border-red-200 bg-red-50/40 p-4 dark:border-red-900 dark:bg-red-950/40">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-red-900 dark:text-red-200">
                      Families to contact
                    </h3>
                    <p className="mt-0.5 text-xs text-red-800/80 dark:text-red-200/80">
                      {familyCount} follow-up call{familyCount === 1 ? '' : 's'} recommended
                    </p>
                  </div>
                  <Chip shape="pill" tone="red">
                    {familyCount}
                  </Chip>
                </div>
                <div className="mt-3 divide-y divide-red-100 text-sm dark:divide-red-900/60">
                  {sortedFamilyRows.map((row) => {
                    const sev = rowSeverityMap.get(row.key) ?? 'red'
                    return (
                      <div key={row.key} className="px-1 py-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-block h-2 w-2 rounded-full ${sev === 'red' ? 'bg-red-600' : 'bg-amber-500'}`}
                          />
                          <button
                            type="button"
                            className={BUTTON_LOOK.stoneNameRed}
                            onClick={() => handleCamperClick(row.cm_id)}
                          >
                            {row.name}
                          </button>
                          {row.grade > 0 && (
                            <span className="dark:text-muted-foreground text-xs text-stone-500">
                              · {row.grade}
                              {['th', 'st', 'nd', 'rd'][((row.grade % 100) - 20) % 10] ||
                                ['th', 'st', 'nd', 'rd'][row.grade % 100] ||
                                'th'}
                            </span>
                          )}
                          <CohortPill cohort={row.cohort} />
                        </div>
                        <div className="mt-1 space-y-0.5 pl-3">
                          {row.subRows.map((sub, i) => (
                            <div
                              key={`${row.key}-${i}`}
                              data-testid={`family-subrow-${row.key}-${i}`}
                              className="dark:text-muted-foreground text-xs text-stone-600"
                            >
                              {sub.detail}
                            </div>
                          ))}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {preCheckError && !impossibilityReport && (
            <div className="px-5 py-2">
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                Pre-check unavailable — couldn&rsquo;t load the impossibility cohort. Re-run
                Pre-Check to see it.
              </div>
            </div>
          )}

          {/* TG-4.6: "Impossible by reason" — by_reason breakdown from pre-check.
          Shows as collapsible stat tiles in post-check's card visual language. */}
          {impossibilityReport &&
            Object.values(impossibilityReport.by_reason).some((items) => items.length > 0) && (
              <div className="px-5 pt-3">
                <div className="dark:border-border dark:bg-muted/30 rounded-xl border border-stone-200 bg-stone-50 p-4">
                  <h3 className="dark:text-foreground text-sm font-semibold text-stone-900">
                    Impossible by reason
                  </h3>
                  <p className="dark:text-muted-foreground mt-0.5 text-xs text-stone-500">
                    Every impossible request grouped by cause — summary only
                  </p>
                  <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {Object.entries(impossibilityReport.by_reason).map(([code, items]) => {
                      // Skip reason codes whose items were all filtered out (e.g.
                      // IMMATERIAL_PARENT rows stripped by the backend) — otherwise
                      // they render a ghost "0" tile. Mirrors PreValidationResultsModal.
                      if (items.length === 0) return null
                      return (
                        <li
                          key={code}
                          className="dark:bg-card flex flex-col rounded-lg bg-white px-3 py-2 text-center"
                        >
                          <span className="text-foreground text-lg font-bold">{items.length}</span>
                          <span className="text-muted-foreground text-xs">
                            {friendlyReasonLabel(code)}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              </div>
            )}

          {/* Placed by gender */}
          {placedRows.length > 0 && (
            <div className="px-5 pt-3">
              <div className="dark:border-border dark:bg-muted/30 rounded-xl border border-stone-200 bg-stone-50 p-4">
                <h3 className="dark:text-foreground text-sm font-semibold text-stone-900">
                  Placed by gender
                </h3>
                <p className="dark:text-muted-foreground mt-0.5 text-xs text-stone-500">
                  Enrolled campers who have a cabin
                </p>
                <div className="mt-2">
                  {placedRows.map(({ label, placed, enrolled }) => (
                    <div
                      key={label}
                      data-testid="placed-by-area"
                      className="flex items-center gap-2 py-1.5"
                    >
                      <span className="dark:text-foreground w-16 text-xs font-medium text-stone-700">
                        {label}
                      </span>
                      <TrackBar
                        variant="capacity"
                        pct={enrolled > 0 ? (placed / enrolled) * 100 : 0}
                        tone={placed < enrolled ? 'amber' : 'emerald'}
                      />
                      <span className="dark:text-muted-foreground min-w-[104px] text-right text-xs text-stone-600">
                        {placed} of {enrolled} placed
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* "Cabins to review" — bunk-composition issues grouped per bunk (one row per
          bunk), each row carrying a red/amber severity dot. Rows are sorted red-first.
          Replaces the former "Bunks needing attention" + "Other issues" sections. */}
          {issuesByBunk.length > 0 && (
            <div className="px-5 pt-3">
              <div className="rounded-xl border border-orange-200 bg-orange-50/40 p-4 dark:border-orange-900 dark:bg-orange-950/40">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-orange-900 dark:text-orange-200">
                      Cabins to review
                    </h3>
                    <p className="mt-0.5 text-xs text-orange-800/80 dark:text-orange-200/80">
                      {cabinCount} {cabinCount === 1 ? 'cabin' : 'cabins'} with warnings
                    </p>
                  </div>
                  <Chip shape="pill" tone="orange">
                    {cabinCount}
                  </Chip>
                </div>
                <ul className="mt-3 space-y-2 text-sm">
                  {issuesByBunk.map(({ bunkName, bunkIssues, severity }) => (
                    <li
                      key={bunkName}
                      data-testid="cabin-review-row"
                      className="dark:bg-card rounded-lg bg-white px-3 py-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-block h-2 w-2 rounded-full ${severity === 'red' ? 'bg-red-600' : 'bg-amber-500'}`}
                        />
                        <span className="dark:text-foreground font-medium text-stone-900">
                          {bunkName}
                        </span>
                        {bunkIssues.map((iss, idx) => {
                          const issueSev = ISSUE_SEVERITY[iss.type] ?? 'amber'
                          return (
                            <Chip
                              key={idx}
                              shape="pill"
                              tone={issueSev === 'red' ? 'red' : 'amber'}
                            >
                              {getIssueTypeLabel(iss.type)}
                            </Chip>
                          )
                        })}
                      </div>
                      <div className="mt-1 space-y-0.5 pl-3">
                        {bunkIssues.map((iss, idx) => (
                          <div
                            key={idx}
                            className="dark:text-muted-foreground text-xs text-stone-600"
                          >
                            {formatBunkIssueDetail(iss)}
                          </div>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
                {/* Honest footer — hidden items that are non-issues */}
                {anyHidden && (
                  <p className="text-muted-foreground mt-3 border-t border-dashed pt-2 text-xs">
                    Hidden as non-issues: {hiddenFooterText}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Honest footer when cabins section is absent but hidden items exist */}
          {issuesByBunk.length === 0 && anyHidden && (
            <div className="px-5 pt-3">
              <p className="text-muted-foreground border-t border-dashed pt-2 text-xs">
                Hidden as non-issues: {hiddenFooterText}
              </p>
            </div>
          )}

          {/* Residual "Other issues" — types neither bunk-level nor suppressed
          (e.g. level_regression). Kept so no issue type silently disappears. */}
          {groupedOtherIssues.length > 0 && (
            <div className="px-5 pt-3">
              <div className="dark:border-border dark:bg-muted/30 rounded-xl border border-stone-200 bg-stone-50 p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="dark:text-foreground text-sm font-semibold text-stone-900">
                      Other issues
                    </h3>
                    <p className="dark:text-muted-foreground mt-0.5 text-xs text-stone-500">
                      Items not covered by Families to contact or Cabins to review
                    </p>
                  </div>
                  <Chip shape="pill" tone="stone">
                    {groupedOtherIssues.reduce((sum, [, g]) => sum + g.issues.length, 0)}
                  </Chip>
                </div>
                <div className="mt-3 space-y-2">
                  {groupedOtherIssues.map(([type, group]) => (
                    <IssueGroup
                      key={type}
                      type={type}
                      issues={group.issues}
                      severity={group.severity}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Success state message */}
          {issues.length === 0 && (
            <EmptyPanel
              frame={false}
              icon={Sparkles}
              title="No issues detected. All bunking assignments look great!"
            />
          )}

          {/* Collapsible Details */}
          {Object.keys(statistics.field_stats).length > 0 && (
            <div className="border-border/50 border-t">
              <button
                onClick={() => setShowDetails(!showDetails)}
                className={`${BUTTON_LOOK.detailsFoldRow} w-full`}
              >
                <span className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4" />
                  Details by request source
                </span>
                {showDetails ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>

              {showDetails && (
                <div className="animate-fade-in space-y-2 px-5 pb-4">
                  {SOURCE_FIELD_ORDER.map((fieldName) => {
                    const stats = statistics.field_stats[fieldName]
                    if (!stats) return null
                    return (
                      <div
                        key={fieldName}
                        className="bg-muted/40 flex items-center justify-between rounded-xl p-3"
                      >
                        <div className="flex items-center gap-3">
                          <span className="text-foreground text-sm font-medium">
                            {formatSourceField(fieldName)}
                          </span>
                          <span className="text-muted-foreground text-xs">
                            {stats.satisfied}/{stats.total}
                          </span>
                        </div>
                        <Chip
                          shape="pill"
                          tone={
                            stats.satisfaction_rate >= 0.8
                              ? 'ok'
                              : stats.satisfaction_rate >= 0.5
                                ? 'amber'
                                : 'red'
                          }
                        >
                          {Math.round(stats.satisfaction_rate * 100)}%
                        </Chip>
                      </div>
                    )
                  })}

                  {/* Capacity info */}
                  {statistics.bunks_over_capacity > 0 && (
                    <div className="text-muted-foreground mt-3 rounded-lg border border-amber-500/10 bg-amber-500/5 p-2 text-xs">
                      <span className="font-medium text-amber-600 dark:text-amber-400">Note:</span>{' '}
                      {statistics.bunks_over_capacity} bunk
                      {statistics.bunks_over_capacity > 1 ? 's are' : ' is'} over capacity
                    </div>
                  )}

                  {statistics.unassigned_campers > 0 && (
                    <div className="text-muted-foreground rounded-lg border border-red-500/10 bg-red-500/5 p-2 text-xs">
                      <span className="font-medium text-red-600 dark:text-red-400">Note:</span>{' '}
                      {statistics.unassigned_campers} camper
                      {statistics.unassigned_campers > 1 ? 's need' : ' needs'} bunk assignment
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        {/* end scrollable body */}

        {/* Footer: timestamp + PDF export + optional close button */}
        <div className="bg-muted/30 border-border/50 flex shrink-0 items-center justify-between border-t px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="text-muted-foreground text-xs">
              {formatDateLook(new Date(results.validated_at), 'usMonthDayYearTime')}
            </span>
            <LazyPdfExportButton
              sessionCmId={sessionCmId}
              scenarioId={scenarioId}
              sessionName={sessionName}
              year={year}
              plannerName={plannerName}
              statistics={statistics}
              issues={results.issues}
              checkedAt={results.validated_at}
              {...(getLogoPath('large') ? { logoUrl: getLogoPath('large')! } : {})}
            />
          </div>
          {!hideCloseButton && onClose && (
            <button
              onClick={onClose}
              className={satisfactionRate >= 0.7 && errorCount === 0 ? KIT_BTN : KIT_BTN2}
            >
              {satisfactionRate >= 0.7 && errorCount === 0 ? 'Looks Great!' : 'Close'}
            </button>
          )}
        </div>
        {/* end footer */}
      </div>
      {/* end flex-col container */}

      {/* CamperDetailsPanel calls useBunkRequestContext() unconditionally;
          SessionHeader (where the Check-Bunking button lives) sits outside
          SessionView's BunkRequestProvider tree, so we mount a local
          session-scoped provider here. The provider mount is hoisted above
          the selectedCamperId gate so opening/closing the details panel
          doesn't churn the provider's observers. Tradeoff: this fires the
          provider's two queries (allBunkRequests + /api/satisfaction) on
          every modal open even if the user never clicks a camper name —
          both queries are cache-warm in the common case (session header
          already populated them). ErrorBoundary catches chunk-load failures. */}
      <BunkRequestProvider sessionCmId={sessionCmId}>
        {selectedCamperId && (
          <ErrorBoundary
            fallback={(error, reset) => (
              <ErrorPanel
                docked
                title={<>Couldn&apos;t load camper details: {error.message}</>}
                action={
                  <button
                    type="button"
                    onClick={() => {
                      reset()
                      setSelectedCamperId(null)
                    }}
                    className={KIT_BTN2}
                  >
                    Close
                  </button>
                }
              />
            )}
          >
            <Suspense fallback={null}>
              <LazyCamperDetailsPanel
                camperId={selectedCamperId}
                onClose={() => setSelectedCamperId(null)}
                openedFromSessionCmId={sessionCmId}
              />
            </Suspense>
          </ErrorBoundary>
        )}
      </BunkRequestProvider>
    </>
  )
}

export default function PostValidationResultsModal({
  isOpen,
  onClose,
  results,
  scenarioId,
  sessionCmId,
  impossibilityReport,
  preCheckError = false,
  sessionName,
  year,
  isRefreshing = false,
}: PostValidationResultsModalProps) {
  return (
    <Modal
      isOpen={isOpen && !!results}
      onClose={onClose}
      header={null}
      footer={null}
      size="md"
      noPadding
      scrollable={false}
    >
      <PostCheckContents
        results={results}
        scenarioId={scenarioId}
        sessionCmId={sessionCmId}
        impossibilityReport={impossibilityReport}
        preCheckError={preCheckError}
        sessionName={sessionName ?? String(sessionCmId)}
        year={year ?? new Date().getFullYear()}
        isRefreshing={isRefreshing}
        onClose={onClose}
      />
    </Modal>
  )
}
