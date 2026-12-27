import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { pb } from '../lib/pocketbase'
import { useAuth } from '../contexts/AuthContext'
import { BunkRequestRow } from './BunkRequestRow'
import { AllCamperRequestsModal } from './AllCamperRequestsModal'
import { queryKeys } from '../utils/queryKeys'
import { BUTTON_LOOK } from '../kit/buttonLooks'
import { Chip } from '../kit/Chip'
import type { BunkRequestsResponse, PersonsResponse } from '../types/pocketbase-types'
import { StateLine } from '../kit/States'
import { NOT_MERGED_AWAY } from '../utils/bunkRequestFilters'

interface CamperRequestSummaryProps {
  requesterCmId: number
  year: number
  currentRequestId: string
  requesterName?: string | undefined
}

/**
 * Renders the full set of bunk requests submitted by a given requester
 * (age preferences last), used in the expanded request row so reviewers
 * can see all asks from a single camper at a glance. The
 * `currentRequestId` row gets a "you are here" ring highlight.
 */
export function CamperRequestSummary({
  requesterCmId,
  year,
  currentRequestId,
  requesterName,
}: CamperRequestSummaryProps) {
  const { user, isLoading: isAuthLoading } = useAuth()
  const [modalOpen, setModalOpen] = useState(false)

  // Staff-review exemption: this fetch intentionally does NOT filter
  // status = "resolved". RequestReviewPanel consumes it to show pending
  // and declined rows for staff approval.
  const {
    data: requests = [],
    isLoading: isLoadingRequests,
    isError: isErrorRequests,
  } = useQuery({
    queryKey: queryKeys.camperRequestSummary(requesterCmId, year),
    queryFn: async () => {
      return pb.collection<BunkRequestsResponse>('bunk_requests').getFullList({
        filter: `requester_id = ${requesterCmId} && year = ${year} && ${NOT_MERGED_AWAY}`,
        sort: '-is_first_requested,request_type',
      })
    },
    staleTime: 30000,
    enabled: !isAuthLoading && !!user && requesterCmId > 0,
  })

  const requesteeIds = useMemo(() => {
    const ids = new Set<number>()
    requests.forEach((r) => {
      if (r.requestee_id && r.requestee_id > 0) {
        ids.add(r.requestee_id)
      }
    })
    return Array.from(ids).sort((a, b) => a - b)
  }, [requests])

  const { data: persons = [], isLoading: isLoadingPersons } = useQuery({
    queryKey: queryKeys.camperRequestSummaryPersons(requesteeIds, year),
    queryFn: async () => {
      if (requesteeIds.length === 0) return []
      const chunks: number[][] = []
      for (let i = 0; i < requesteeIds.length; i += 50) {
        chunks.push(requesteeIds.slice(i, i + 50))
      }
      const results = await Promise.all(
        chunks.map((chunk) =>
          pb.collection<PersonsResponse>('persons').getFullList({
            filter: `(${chunk.map((id) => `cm_id = ${id}`).join(' || ')}) && year = ${year}`,
          })
        )
      )
      return results.flat()
    },
    enabled: !isAuthLoading && !!user && requesteeIds.length > 0,
    staleTime: 30000,
  })

  const personMap = useMemo(() => new Map(persons.map((p) => [p.cm_id, p])), [persons])

  const isLoading = isAuthLoading || isLoadingRequests || isLoadingPersons
  const nonAgeRequests = requests.filter((r) => r.request_type !== 'age_preference')
  // Usually one, but two are kept when a family's answers disagree ("older" and "younger").
  const agePreferenceRequests = requests.filter(
    (r) => r.request_type === 'age_preference' && r.age_preference_target
  )
  const isEmpty = !isLoading && !isErrorRequests && requests.length === 0

  // Modal is rendered outside the branched body so that a transient loading
  // state — e.g. when the user updates a request's target from inside the
  // modal, the resulting requestee_id change forces the persons query into a
  // fresh isLoading=true cycle — does not unmount the modal mid-flow.
  const modalNode = (
    <AllCamperRequestsModal
      isOpen={modalOpen}
      onClose={() => setModalOpen(false)}
      requesterCmId={requesterCmId}
      requesterName={requesterName ?? 'this camper'}
      year={year}
      currentRequestId={currentRequestId}
    />
  )

  if (isLoading) {
    return (
      <>
        <StateLine loading as="div" className="py-2">
          Loading requests...
        </StateLine>
        {modalNode}
      </>
    )
  }

  if (isErrorRequests) {
    return (
      <>
        <StateLine tone="error" as="div" className="py-2">
          Failed to load requests
        </StateLine>
        {modalNode}
      </>
    )
  }

  if (isEmpty) {
    return (
      <>
        <StateLine as="div" className="py-2">
          No other requests
        </StateLine>
        {modalNode}
      </>
    )
  }

  const currentBadge = (
    <Chip shape="pill" tone="ok">
      Current request
    </Chip>
  )

  return (
    <div className="space-y-1">
      <div className="mb-1 flex items-center justify-between">
        <div className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
          Requests from this camper
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className={BUTTON_LOOK.forestOutlineXs}
          aria-label="Manage this camper's requests"
        >
          Manage this camper's requests
          <ArrowRight className="h-3 w-3" />
        </button>
      </div>

      {nonAgeRequests.map((request) => {
        const targetPerson = request.requestee_id
          ? (personMap.get(request.requestee_id) ?? null)
          : null
        const isCurrent = request.id === currentRequestId
        return (
          <div key={request.id} data-testid={`request-row-${request.id}`}>
            <BunkRequestRow
              request={request}
              targetPerson={targetPerson}
              isCurrent={isCurrent}
              badge={isCurrent ? currentBadge : undefined}
            />
          </div>
        )
      })}

      {agePreferenceRequests.map((request, index) => {
        const isCurrent = request.id === currentRequestId
        return (
          <div
            key={request.id}
            className={
              index === 0 && nonAgeRequests.length > 0 ? 'border-border/50 mt-3 border-t pt-2' : ''
            }
            data-testid={`request-row-${request.id}`}
          >
            <BunkRequestRow
              request={request}
              isCurrent={isCurrent}
              badge={isCurrent ? currentBadge : undefined}
            />
          </div>
        )
      })}

      {modalNode}
    </div>
  )
}
