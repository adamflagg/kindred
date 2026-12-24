import { useMemo } from 'react'

import { useSessionSatisfaction } from '../../hooks/useSessionSatisfaction'
import { formatDateLook } from '../../kit/dateFormats'
import type { PillTone } from '../../kit/kitStyles'
import Modal from '../../kit/Modal'
import { StatusPill } from '../../kit/Pills'
import { StateLine } from '../../kit/States'
import { KIT_BODY, KIT_SMALL } from '../../kit/tokens'
import {
  countUploadChanges,
  needsReview,
  type UploadChange,
  type UploadedRequest,
} from '../../services/sessionUploadChanges'
import type { Bunk, Camper } from '../../types/app-types'
import { emptyCamperSatisfaction, type CamperSatisfaction } from '../../types/satisfaction'
import { formatReason, shouldShowReasonInStatus } from '../../utils/dispositionColors'
import { formatGradeName } from '../../utils/gradeUtils'
import { safeSourceFromField } from '../../utils/sourceFromField'

interface Props {
  /** Always-mounted by the chip (kindred#2529) so the exit fade can play. */
  isOpen: boolean
  sessionCmId: number
  sessionName: string
  uploadedAt: string | null
  /** From `useLastUploadSummary`: the rows the button counted. */
  changes: UploadChange[]
  /** The board's campers and cabins, in whichever scenario it is showing. Empty while they load. */
  campers: Camper[]
  bunks: Bunk[]
  onClose: () => void
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/** "Riley Sam" sorts under Sam. A camper who has left the session has only their full name. */
const lastName = (change: UploadChange, camper: Camper | undefined) =>
  camper?.last_name ?? change.camperName.split(' ').at(-1) ?? ''

function Asked({ request, target }: { request: UploadedRequest; target: string }) {
  if (request.request_type === 'age_preference') {
    return <>Prefers {request.age_preference_target || 'older or younger'} campers</>
  }
  return (
    <>
      <span className="text-muted-foreground">
        {request.request_type === 'not_bunk_with' ? 'Keep apart from' : 'Bunk with'}
      </span>{' '}
      <span className="font-medium">{target || 'Unknown'}</span>
    </>
  )
}

function Reading({ request }: { request: UploadedRequest }) {
  if (needsReview(request)) return <StatusPill tone="amber">Needs review</StatusPill>
  if (request.status === 'declined') return <StatusPill tone="stone">Not used</StatusPill>
  return <span className={KIT_SMALL}>Matched</span>
}

type Pill = readonly [tone: PillTone, words: string]

/** What a placed camper has got, counted as the board's own warnings count it. */
function placedPills({ counted_totals, immaterial }: CamperSatisfaction): Pill[] {
  const { material_parent: family, staff } = counted_totals
  const pills: Pill[] = []
  if (family.total === 1) {
    pills.push(
      family.satisfied === 1 ? ['ok', 'Family request met'] : ['red', 'Family request not met']
    )
  } else if (family.total > 1) {
    pills.push(
      family.satisfied === 0
        ? ['red', `None of ${family.total} family requests met`]
        : ['ok', `${family.satisfied} of ${family.total} family requests met`]
    )
  }
  const missed = staff.total - staff.satisfied
  if (missed > 0) {
    pills.push([
      'amber',
      missed === 1 ? 'Staff request not met' : `${missed} staff requests not met`,
    ])
  }
  if (pills.length > 0) return pills
  // The form's older/younger question on its own: shown, but no warning counts it.
  if (immaterial.total > 0) {
    return [['muted', `Age preference ${immaterial.satisfied > 0 ? 'met' : 'not met'}`]]
  }
  return [['muted', 'No family request matched yet']]
}

function CamperGroup({
  change,
  camper,
  cabin,
  pills,
  nameOf,
}: {
  change: UploadChange
  camper: Camper | undefined
  cabin: string | undefined
  pills: Pill[]
  nameOf: (request: UploadedRequest) => string
}) {
  const facts = [
    cabin,
    formatGradeName(camper?.grade_name, 'long'),
    change.changedAnswer && 'changed answer',
  ]
  return (
    <div
      data-testid={`upload-camper-${change.camperName}`}
      className="border-border/60 dark:border-border/40 border-b py-2 first:pt-0 last:border-b-0"
    >
      <div className="flex items-start gap-2">
        <div className="flex flex-wrap items-center gap-x-1.5">
          <span data-testid="camper-group-name" className="text-sm font-bold">
            {change.camperName}
          </span>
          <span className={`${KIT_SMALL} whitespace-nowrap`}>
            {facts.filter(Boolean).join(' · ')}
          </span>
        </div>
        <span className="ml-auto flex flex-none items-center gap-1">
          {pills.map(([tone, words]) => (
            <StatusPill key={words} tone={tone}>
              {words}
            </StatusPill>
          ))}
        </span>
      </div>
      {change.requests.map((r) => (
        <div key={r.id} className={`flex items-baseline gap-2 pt-1 pl-4 ${KIT_BODY}`}>
          <span>
            <Asked request={r} target={nameOf(r)} />
          </span>
          {safeSourceFromField(r.source_field) === 'staff' && (
            <span className={`${KIT_SMALL} whitespace-nowrap`}>staff note</span>
          )}
          <span className="ml-auto flex flex-none items-baseline gap-2">
            {r.disposition_reason !== 'needs_review' &&
              shouldShowReasonInStatus(r.status, r.disposition_reason) && (
                <span className={KIT_SMALL}>{formatReason(r.disposition_reason)}</span>
              )}
            <Reading request={r} />
          </span>
        </div>
      ))}
    </div>
  )
}

/**
 * The last CSV upload, camper by camper: every request in an answer it added or changed, whether
 * each one matched, and how the camper stands on the board now.
 *
 * A request that is new inside a changed answer cannot be told from the ones that were already
 * there: the old requests are deleted when the changed answer is read.
 */
export default function SessionUploadChangesModal({
  isOpen,
  sessionCmId,
  sessionName,
  uploadedAt,
  changes,
  campers,
  bunks,
  onClose,
}: Props) {
  const { data: satisfaction, isError } = useSessionSatisfaction(sessionCmId, { enabled: isOpen })

  const camperById = useMemo(() => new Map(campers.map((c) => [c.person_cm_id, c])), [campers])
  const cabinById = useMemo(() => new Map(bunks.map((b) => [b.cm_id, b.name])), [bunks])
  const sorted = useMemo(
    () =>
      changes.toSorted(
        (a, b) =>
          Number(b.requests.some(needsReview)) - Number(a.requests.some(needsReview)) ||
          lastName(a, camperById.get(a.camperCmId)).localeCompare(
            lastName(b, camperById.get(b.camperCmId))
          )
      ),
    [changes, camperById]
  )
  const { total, needReview } = countUploadChanges(changes)

  const pillsFor = (camper: Camper | undefined): Pill[] => {
    if (campers.length === 0) return []
    if (camper === undefined) return [['stone', 'No longer in this session']]
    if (!camper.assigned_bunk_cm_id) return [['stone', 'Not placed yet']]
    if (satisfaction === undefined) return []
    const id = camper.person_cm_id
    return placedPills(satisfaction.campers[String(id)] ?? emptyCamperSatisfaction(id))
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`What's new — ${sessionName}`}
      subtitle={
        <>
          {uploadedAt !== null && (
            <div className={KIT_SMALL}>
              Uploaded {formatDateLook(new Date(uploadedAt), 'usMonthDayYearTime')}
            </div>
          )}
          <div className={KIT_SMALL}>
            <span className="text-foreground font-semibold">
              {plural(total, 'request')} from {plural(changes.length, 'camper')}
            </span>
            {needReview > 0 && (
              <>
                {' · '}
                <span className="font-semibold whitespace-nowrap text-amber-700 dark:text-amber-400">
                  {needReview} {needReview === 1 ? 'needs' : 'need'} review
                </span>
              </>
            )}
          </div>
        </>
      }
      size="md"
      scrollable
    >
      {isError && satisfaction === undefined && (
        <StateLine tone="destructiveSm" className="pb-3">
          Couldn't load how campers stand now.
        </StateLine>
      )}
      {sorted.map((change) => {
        const camper = camperById.get(change.camperCmId)
        const cabin = camper?.assigned_bunk_cm_id
        return (
          <CamperGroup
            key={change.camperCmId}
            change={change}
            camper={camper}
            cabin={cabin === undefined ? undefined : cabinById.get(cabin)}
            pills={pillsFor(camper)}
            nameOf={(r) => camperById.get(r.requestee_id)?.name ?? r.requested_person_name}
          />
        )
      })}
    </Modal>
  )
}
