import { memo, type ReactNode } from 'react'

interface BunkWarningsProps {
  isOverCapacity: boolean
  ageGapWarning: boolean
  gradeRatioWarning: boolean
  tooManyGradesWarning: boolean
  /** The cabin's grades and the ones skipped between them, or null. */
  gradeGapWarning: string | null
  capacity: number
  isLocked?: boolean
}

const WarningBox = ({ children }: { children: ReactNode }) => (
  <div className="bg-destructive/10 border-destructive/30 text-destructive rounded-xl border p-2.5 text-xs">
    {children}
  </div>
)

export const BunkWarnings = memo(function BunkWarnings({
  isOverCapacity,
  ageGapWarning,
  gradeRatioWarning,
  tooManyGradesWarning,
  gradeGapWarning,
  capacity,
  isLocked,
}: BunkWarningsProps) {
  const hasWarnings =
    (isOverCapacity ||
      ageGapWarning ||
      gradeRatioWarning ||
      tooManyGradesWarning ||
      gradeGapWarning !== null) &&
    !isLocked

  if (!hasWarnings) return null

  return (
    <div className="mt-3 space-y-2">
      {isOverCapacity && (
        <WarningBox>
          <strong>Over Capacity:</strong> Bunk exceeds standard capacity of {capacity} campers
        </WarningBox>
      )}
      {ageGapWarning && (
        <WarningBox>
          <strong>Age Spread Warning:</strong> Age difference exceeds 24 months (2 years)
        </WarningBox>
      )}
      {gradeRatioWarning && (
        <WarningBox>
          <strong>Grade Ratio Warning:</strong> More than 67% of campers are from a single grade
        </WarningBox>
      )}
      {tooManyGradesWarning && (
        <WarningBox>
          <strong>Too Many Grades:</strong> Bunk has more than 2 different grades
        </WarningBox>
      )}
      {gradeGapWarning !== null && (
        <WarningBox>
          <strong>Non-Adjacent Grades:</strong> Bunk has {gradeGapWarning}
        </WarningBox>
      )}
    </div>
  )
})
