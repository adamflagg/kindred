import { Fragment } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import clsx from 'clsx'
import { Network, ArrowLeftRight, Lock, LockOpen } from 'lucide-react'
import type { BunkWithCampers, Camper } from '../types/app-types'
import type { CardNoteSlots } from '../types/noteSlots'
import CamperCard from './CamperCard'
import { useBunkRequestsFromContext } from '../hooks'
import { formatGradeOrdinal, missingGrades } from '../utils/gradeUtils'
import { getDisplayAgeForYear, shownAge } from '../utils/displayAge'
import { ageToMonths, displayCampMinderAge } from '../utils/age'
import { isAGBunkName } from '../utils/bunkNaming'
import { useYear } from '../hooks/useCurrentYear'
import { useLockGroupContext } from '../contexts/LockGroupContext'
import { BunkUtilizationBar } from './BunkUtilizationBar'
import { BunkWarnings } from './BunkWarnings'
import { isAgSession } from '../utils/sessionTypePredicates'
import { buildCsvContent, downloadCsv, slugify, todayIso } from '../utils/csvExport'
import { buildCamperRows, CAMPER_CSV_HEADERS } from '../utils/csvExportHelpers'
import { KIT_GLYPH_BTN } from '../kit/tokens'
import { CsvButton } from '../kit/CsvButton'

interface BunkCardProps {
  bunk: BunkWithCampers
  onCamperClick?: (camper: Camper) => void
  onCamperLockToggle?: (camper: Camper) => void
  onCamperUnassign?: (camper: Camper) => void
  onShowSocialGraph?: () => void
  onSwapClick?: (() => void) | undefined
  isDragging?: boolean
  isProductionMode?: boolean
  defaultCapacity?: number
  activeDragCamper?: Camper | null
  /** Whether this cabin is locked from re-solving */
  isLocked?: boolean
  /** Called when the lock/unlock button is clicked (only renders when provided) */
  onToggleLock?: () => void
  /** Board-note slots per camper; a STABLE function returning cached objects (`useNoteSlots`). */
  camperNoteSlots?: ((camper: Camper) => CardNoteSlots | undefined) | undefined
}

function BunkCard({
  bunk,
  onCamperClick,
  onCamperLockToggle,
  onCamperUnassign,
  onShowSocialGraph,
  onSwapClick,
  isDragging = false,
  isProductionMode = false,
  defaultCapacity = 12,
  activeDragCamper = null,
  isLocked = false,
  onToggleLock,
  camperNoteSlots,
}: BunkCardProps) {
  const viewingYear = useYear()

  // Check if this bunk is a valid drop target for the dragged camper
  const isValidDropTarget = (): boolean => {
    if (!activeDragCamper) return true // No drag = valid

    const bunkGender = bunk.gender.toLowerCase()
    const isFromAGSession = activeDragCamper.expand?.session
      ? isAgSession(activeDragCamper.expand.session)
      : false

    if (isFromAGSession) {
      // AG campers can go to any Mixed (AG) bunk. The cabin number in an AG
      // bunk's name (e.g. "AG-6") is a physical location, not a grade — #1800
      // made that authoritative on the sync side by pairing AG bunks to AG
      // sessions via bunk_plans instead of parsing the cabin number. This
      // used to also require the cabin number to fall inside the session's
      // grade range, which broke Session 2 (AG-6, "7th & 8th grades") and
      // only "worked" for Sessions 3-4 by coincidence.
      return bunkGender === 'mixed'
    }

    // Non-AG campers go to gendered bunks based on their gender
    if (activeDragCamper.gender === 'M') {
      return bunkGender === 'm' || bunk.name.startsWith('B-')
    }
    if (activeDragCamper.gender === 'F') {
      return bunkGender === 'f' || bunk.name.startsWith('G-')
    }

    return true // Unknown gender = allow anywhere
  }

  const dropDisabled = isProductionMode || !isValidDropTarget()

  const { setNodeRef, isOver } = useDroppable({
    id: `bunk-${bunk.id}`,
    disabled: dropDisabled,
  })

  // Get lock group context for draft mode lock states
  const { getCamperLockState, getCamperLockGroupColor, isDraftMode } = useLockGroupContext()

  // Get bunk request status for all campers in this bunk
  const camperPersonIds = bunk.campers.map((c) => c.person_cm_id)
  const { data: requestStatus = {} } = useBunkRequestsFromContext(camperPersonIds)

  const utilizationColor =
    bunk.occupancy > defaultCapacity
      ? 'text-red-600 dark:text-red-400'
      : bunk.utilization >= 90
        ? 'text-orange-600 dark:text-orange-400'
        : bunk.utilization >= 70
          ? 'text-yellow-600 dark:text-yellow-400'
          : 'text-green-600 dark:text-green-400'

  // The display age (owner ruling 2026-09-24, utils/displayAge.ts) — the order, the range and the gap
  // warning (these two through `shownAge`) and the CSV all read it, so none of them can disagree with
  // the ages printed. Never the stored snapshot, which drifts with each row's sync date.
  const displayAgeOf = (c: Camper) =>
    getDisplayAgeForYear(c, viewingYear, c.expand?.session?.start_date)

  // All-gender cabins mix ages and grades on purpose; Check Bunking and the optimizer leave them out too.
  const mixesOnPurpose = bunk.gender === 'Mixed' || isAGBunkName(bunk.name)
  const isTooMuchOfOneGrade = (percentage: number) => !mixesOnPurpose && percentage > 67

  // Calculate grade distribution, age range, and capacity warnings
  // React Compiler will automatically optimize these calculations
  const calculateBunkStats = () => {
    const ageOf = (c: Camper) => displayAgeOf(c) ?? 0
    const byAge = (a: Camper, b: Camper) => ageOf(a) - ageOf(b)

    // Quick path when dragging - just sort campers
    if (isDragging) {
      const sorted = bunk.campers.toSorted(byAge)
      return {
        gradeDistribution: null,
        ageRange: null,
        sortedCampers: sorted,
        ageGapWarning: false,
        gradeRatioWarning: false,
        tooManyGradesWarning: false,
        gradeGapWarning: null,
        isOverCapacity: false,
      }
    }
    // Calculate over capacity inside useMemo
    const isOverCapacity = bunk.occupancy > defaultCapacity

    // Sort campers by age (youngest to oldest)
    const sorted = bunk.campers.toSorted(byAge)

    // Calculate grade distribution
    const gradeCounts = new Map<number, number>()
    bunk.campers.forEach((camper) => {
      const grade = camper.grade
      gradeCounts.set(grade, (gradeCounts.get(grade) ?? 0) + 1)
    })

    // Get all grades sorted by count
    const sortedGrades = Array.from(gradeCounts.entries()).sort((a, b) => b[1] - a[1])

    let gradeDistribution = null
    let gradeRatioWarning = false
    const tooManyGradesWarning = !mixesOnPurpose && sortedGrades.length > 2
    const grades = sortedGrades.map(([grade]) => grade).sort((a, b) => a - b)
    const missing = mixesOnPurpose ? [] : missingGrades(grades)
    const gradeGapWarning =
      missing.length > 0 ? `grades ${grades.join(', ')} (missing ${missing.join(', ')})` : null

    if (sortedGrades.length === 1) {
      gradeDistribution = { single: sortedGrades[0] }
    } else if (sortedGrades.length === 2) {
      const firstGrade = sortedGrades[0]
      const secondGrade = sortedGrades[1]
      if (!firstGrade || !secondGrade) {
        gradeDistribution = null
      } else {
        let [grade1, count1] = firstGrade
        let [grade2, count2] = secondGrade

        // Ensure younger grade (lower number) is first
        if (grade1 > grade2) {
          ;[grade1, grade2] = [grade2, grade1]
          ;[count1, count2] = [count2, count1]
        }

        const total = bunk.campers.length
        const ratio1 = Math.round((count1 / total) * 100)
        const ratio2 = Math.round((count2 / total) * 100)
        gradeDistribution = {
          type: 'double',
          grade1,
          grade2,
          ratio1,
          ratio2,
          count1,
          count2,
        }

        // Check if any grade exceeds 67% ratio
        gradeRatioWarning = isTooMuchOfOneGrade(ratio1) || isTooMuchOfOneGrade(ratio2)
      }
    } else if (sortedGrades.length >= 3) {
      // For 3+ grades, show all of them
      const total = bunk.campers.length
      const gradesWithPercentages = sortedGrades
        .map(([grade, count]) => ({
          grade,
          count,
          percentage: Math.round((count / total) * 100),
        }))
        .sort((a, b) => a.grade - b.grade) // Sort by grade number for display
      gradeDistribution = { type: 'multiple', grades: gradesWithPercentages }

      // Check if any grade exceeds 67% ratio
      gradeRatioWarning = gradesWithPercentages.some((g) => isTooMuchOfOneGrade(g.percentage))
    }

    // Calculate age range (24 months = 2 years). A camper with no birthdate has no age, so it leaves them out;
    // Check Bunking lists them (owner ruling 2026-12-23).
    let ageRange = null
    let ageGapWarning = false
    const ages = sorted
      .map((c) => shownAge(c, viewingYear, c.expand?.session?.start_date))
      .filter((age) => age !== null)
    const youngest = ages[0]
    const oldest = ages.at(-1)
    if (youngest !== undefined && oldest !== undefined) {
      ageRange = { youngest, oldest }
      ageGapWarning = !mixesOnPurpose && ageToMonths(oldest) - ageToMonths(youngest) > 24
    }

    return {
      gradeDistribution,
      ageRange,
      sortedCampers: sorted,
      ageGapWarning,
      gradeRatioWarning,
      tooManyGradesWarning,
      gradeGapWarning,
      isOverCapacity,
    }
  }

  const {
    gradeDistribution,
    ageRange,
    sortedCampers,
    ageGapWarning,
    gradeRatioWarning,
    tooManyGradesWarning,
    gradeGapWarning,
    isOverCapacity,
  } = calculateBunkStats()
  const hasWarning =
    (ageGapWarning ||
      gradeRatioWarning ||
      tooManyGradesWarning ||
      gradeGapWarning !== null ||
      isOverCapacity) &&
    !isLocked

  return (
    <div
      data-bunk-card
      ref={setNodeRef}
      className={clsx(
        'card-lodge relative p-4 transition-all',
        isOver && 'ring-primary bg-primary/5 ring-2',
        'hover:shadow-lodge-lg',
        hasWarning && 'border-destructive/50 border-2',
        // Locked cabin — amber ring + subtle tint
        isLocked &&
          'bg-amber-50/30 ring-2 ring-amber-400/70 dark:bg-amber-900/10 dark:ring-amber-500/60',
        // Disabled drop target styling - grey out invalid gender matches
        dropDisabled && activeDragCamper && 'pointer-events-none opacity-40'
      )}
      style={{
        contain: 'layout style paint',
        willChange: isDragging ? 'transform' : 'auto',
      }}
    >
      {/* Header */}
      <div className="mb-3 flex items-center justify-between">
        <div className="flex-1">
          <h3 className="flex items-center gap-2 text-lg font-semibold">
            {bunk.name}
            {hasWarning && <span className="text-sm text-red-600">⚠️</span>}
          </h3>
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-3 text-sm">
              <span className={clsx('font-medium', utilizationColor)}>
                {bunk.occupancy}/{defaultCapacity}
              </span>
              {gradeDistribution && (
                <div className="text-muted-foreground flex-1">
                  {gradeDistribution.single ? (
                    <>{formatGradeOrdinal(gradeDistribution.single[0])}</>
                  ) : gradeDistribution.type === 'double' ? (
                    <>
                      <span
                        className={
                          isTooMuchOfOneGrade(gradeDistribution.ratio1 ?? 0)
                            ? 'font-medium text-red-600'
                            : ''
                        }
                      >
                        {formatGradeOrdinal(gradeDistribution.grade1)}: {gradeDistribution.count1}
                      </span>
                      {' | '}
                      <span
                        className={
                          isTooMuchOfOneGrade(gradeDistribution.ratio2 ?? 0)
                            ? 'font-medium text-red-600'
                            : ''
                        }
                      >
                        {formatGradeOrdinal(gradeDistribution.grade2)}: {gradeDistribution.count2}
                      </span>
                    </>
                  ) : gradeDistribution.type === 'multiple' ? (
                    <div className="flex flex-wrap items-center text-xs">
                      {gradeDistribution.grades?.map((g, index) => (
                        <Fragment key={g.grade}>
                          {index > 0 && <span className="mx-1">|</span>}
                          <span
                            className={clsx(
                              'whitespace-nowrap',
                              isTooMuchOfOneGrade(g.percentage) && 'font-medium text-red-600'
                            )}
                          >
                            {formatGradeOrdinal(g.grade)}: {g.count}
                          </span>
                        </Fragment>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}
            </div>
            {ageRange && (
              <div
                className={clsx(
                  'text-xs',
                  ageGapWarning ? 'font-medium text-red-600' : 'text-muted-foreground'
                )}
              >
                Ages: {displayCampMinderAge(ageRange.youngest)} -{' '}
                {displayCampMinderAge(ageRange.oldest)}
                {ageGapWarning && ' ⚠️'}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1">
          {bunk.campers.length > 0 && (
            <CsvButton
              look="ghostIcon"
              title="Export bunk to CSV"
              onDownload={() => {
                // Derive a session map from the campers' expand data
                // (campers already carry their session names via expand)
                const sessions = bunk.campers
                  .filter((c) => c.expand?.session)
                  .map((c) => c.expand!.session!)
                  .filter((s, idx, arr) => arr.findIndex((x) => x.cm_id === s.cm_id) === idx)
                const rows = buildCamperRows(bunk.campers, sessions, { ageOf: displayAgeOf })
                const csv = buildCsvContent([...CAMPER_CSV_HEADERS], rows)
                const sessionName = sessions[0]?.name ?? ''
                const sessionPart = sessionName ? `-${slugify(sessionName)}` : ''
                downloadCsv(csv, `bunk-${slugify(bunk.name)}${sessionPart}-${todayIso()}.csv`)
              }}
            />
          )}
          {onSwapClick && (
            <button
              onClick={onSwapClick}
              className={KIT_GLYPH_BTN}
              title="Swap this bunk's roster with another bunk"
              aria-label="Swap bunk"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>
          )}
          {onShowSocialGraph && bunk.campers.length > 0 && (
            <button
              onClick={onShowSocialGraph}
              className={KIT_GLYPH_BTN}
              title="View social network"
            >
              <Network className="h-5 w-5" />
            </button>
          )}
          {onToggleLock && (
            <button
              onClick={onToggleLock}
              className={KIT_GLYPH_BTN}
              title={isLocked ? 'Unlock cabin' : 'Lock cabin'}
              aria-label={isLocked ? 'Unlock cabin' : 'Lock cabin'}
              aria-pressed={!!isLocked}
            >
              {isLocked ? (
                <Lock className="h-4 w-4 text-amber-500" />
              ) : (
                <LockOpen className="h-4 w-4" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Utilization Bar */}
      <BunkUtilizationBar
        utilization={bunk.utilization}
        occupancy={bunk.occupancy}
        capacity={defaultCapacity}
      />

      {/* Campers List */}
      <div className="min-h-[100px] space-y-2">
        <SortableContext
          items={sortedCampers.map((c) => c.id)}
          strategy={verticalListSortingStrategy}
        >
          {sortedCampers.length === 0
            ? !isProductionMode && (
                <p className="text-muted-foreground py-8 text-center">Drop campers here</p>
              )
            : sortedCampers.map((camper) => (
                <CamperCard
                  key={camper.id}
                  camper={camper}
                  isDraggable={!isProductionMode}
                  isProductionMode={isProductionMode}
                  {...(onCamperClick && { onClick: onCamperClick })}
                  hasRequests={
                    camper.person_cm_id in requestStatus
                      ? (requestStatus[camper.person_cm_id] ?? true)
                      : true
                  }
                  {...(onCamperLockToggle && {
                    onLockToggle: onCamperLockToggle,
                  })}
                  {...(onCamperUnassign && { onUnassign: onCamperUnassign })}
                  lockState={isDraftMode ? getCamperLockState(camper.person_cm_id) : 'none'}
                  lockGroupColor={
                    isDraftMode ? getCamperLockGroupColor(camper.person_cm_id) : undefined
                  }
                  isDraftMode={isDraftMode}
                  noteSlots={camperNoteSlots?.(camper)}
                />
              ))}
        </SortableContext>
      </div>

      {/* Warnings */}
      <BunkWarnings
        isOverCapacity={isOverCapacity}
        ageGapWarning={ageGapWarning}
        gradeRatioWarning={gradeRatioWarning}
        tooManyGradesWarning={tooManyGradesWarning}
        gradeGapWarning={gradeGapWarning}
        capacity={defaultCapacity}
        isLocked={isLocked}
      />
    </div>
  )
}

export default BunkCard
