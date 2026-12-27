import { DollarSign } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useParams } from 'react-router'

import { QueryGuard } from '../../kit/QueryGuard'
import { type AidAsOf, type AidView } from '../../components/camperships/view/asOf'
import { formatLongDate } from '../../kit/dates'
import { EmptyPanel } from '../../kit/States'
import {
  HouseholdAddCommitment,
  HouseholdPlaceOnCamper,
} from '../../components/camperships/grants/HouseholdGrantForms'
import { needsCamperOnPage } from '../../components/camperships/grants/placeModel'
import { IncomeCorrection } from '../../components/camperships/household/CaseworkForms'
import { GrantHoldFix } from '../../components/camperships/household/GrantHoldFix'
import { FormsHoldActions, HoldActions } from '../../components/camperships/household/HoldActions'
import { FamilyNotes } from '../../components/camperships/household/FamilyNotes'
import { HoldBanners } from '../../components/camperships/household/HoldBanners'
import { RetiredNote } from '../../components/camperships/household/RetiredNote'
import { WithdrawnRequestLink } from '../../components/camperships/household/OtherRequestLink'
import { HouseholdCards } from '../../components/camperships/household/HouseholdCards'
import {
  bandPeople,
  bandSubtitle,
  bandTitle,
  uncoveredCost,
} from '../../components/camperships/household/householdModel'
import { HouseholdTotals } from '../../components/camperships/household/HouseholdTotals'
import { HouseholdTabs, type KeptTab } from '../../components/camperships/household/HouseholdTabs'
import { QueueWalkStrip } from '../../components/camperships/household/QueueWalkStrip'
import { UseFormStrip } from '../../components/camperships/household/UseFormControls'
import { useFormsControl } from '../../components/camperships/household/useFormsControl'
import { WorkingRequestCard } from '../../components/camperships/household/WorkingRequestCard'
import {
  useEditorExits,
  type EditorExits,
} from '../../components/camperships/household/editorExits'
import { useQueueWalk } from '../../components/camperships/household/useQueueWalk'
import { programWords } from '../../components/camperships/requests/programLabel'
import { AidDefinitionNotes } from '../../components/camperships/shell/AidDefinitionNotes'
import { AidPageBand } from '../../components/camperships/shell/AidPageBand'
import { useAidAsOf } from '../../hooks/camperships/useAidAsOf'
import { useAidDefinitions } from '../../hooks/camperships/useAidDefinitions'
import { useAidHouseholdPage } from '../../hooks/camperships/useAidHouseholdPage'
import { useAidApprovedRules } from '../../hooks/camperships/useAidRules'
import { usePermissions } from '../../hooks/usePermissions'
import { useYear } from '../../hooks/useCurrentYear'
import { Permission } from '../../constants/permissions'
import { hasStatus } from '../../services/camperships/aidApi'
import type { ApiAidHouseholdPage } from '../../types/api-types'
import { TEXT_LOOK } from '../../kit/textLooks'

/** The household page reads live only (#2924 Known limits; Decision 36). */
const LIVE: AidAsOf = { kind: 'live' }

function HouseholdBody({
  page,
  view,
  canWork,
  canApprove,
  exits,
  programNames,
  hash,
  keptTab,
  onKeepTab,
}: {
  page: ApiAidHouseholdPage
  view: AidView
  canWork: boolean
  canApprove: boolean
  exits: EditorExits
  programNames: Readonly<Record<string, string>>
  hash: string
  keptTab: KeptTab | null
  onKeepTab: (tab: KeptTab) => void
}) {
  // Use X's Form (round 3, section 3): the Income tab's strip, above the disagreeing answers.
  const forms = useFormsControl(page)
  return (
    <>
      <HouseholdCards page={page} />
      <HoldBanners
        page={page}
        actions={
          canWork
            ? (request, code) => (
                <HoldActions
                  request={request}
                  code={code}
                  after={
                    code === 'duplicate_survivor_withdrawn' ? (
                      <WithdrawnRequestLink
                        page={page}
                        request={request}
                        view={view}
                        beforeLeave={exits.beforeLeave}
                      />
                    ) : code === 'grant_not_attached' ? (
                      <GrantHoldFix
                        page={page}
                        causes={request.row.holds.find((h) => h.code === code)?.causes ?? []}
                        view={view}
                      />
                    ) : undefined
                  }
                />
              )
            : undefined
        }
        formsActions={
          canWork
            ? (requests, incomeOpen) => (
                <FormsHoldActions requests={requests} incomeOpen={incomeOpen} />
              )
            : undefined
        }
      />
      <FamilyNotes page={page} />
      {page.requests.map((request) => (
        <WorkingRequestCard
          key={request.row.request_id}
          request={request}
          page={page}
          view={view}
          canWork={canWork}
          canApprove={canApprove}
          exits={exits}
        />
      ))}
      <HouseholdTabs
        page={page}
        programNames={programNames}
        hash={hash}
        kept={keptTab}
        onKeep={onKeepTab}
        formStrip={
          canWork
            ? (income) => <UseFormStrip page={page} income={income} control={forms} />
            : undefined
        }
        correct={
          canWork
            ? (income, answer, opening) => (
                <IncomeCorrection
                  page={page}
                  income={income}
                  answer={answer}
                  exits={exits}
                  open={opening.open}
                  onOpenChange={opening.setOpen}
                />
              )
            : undefined
        }
        grantForms={
          canWork
            ? {
                addCommitment: (opening) => (
                  <HouseholdAddCommitment page={page} opening={opening} exits={exits} />
                ),
                placeOnCamper: (grant, opening) =>
                  needsCamperOnPage(grant) ? (
                    <HouseholdPlaceOnCamper
                      page={page}
                      grant={grant}
                      opening={opening}
                      exits={exits}
                    />
                  ) : null,
              }
            : undefined
        }
      />
    </>
  )
}

/**
 * Lands on the place a link names ("#income", "#request-<id>": the grid's next steps; scan H1). The app
 * has no scroll restoration and a click goes through navigate(), so the browser never does it. Once
 * per hash, once the section has rendered (it is absent while the read loads): a refetch does not
 * pull the page back.
 */
function useScrollToHash() {
  const { hash } = useLocation()
  const done = useRef<string | null>(null)
  useEffect(() => {
    if (hash === '' || done.current === hash) return
    const target = document.getElementById(hash.slice(1))
    if (target === null) return
    done.current = hash
    target.scrollIntoView({ block: 'start' })
  })
}

/**
 * `/aid/households/:householdCmId` (§6.3; D8, D26, D32, D77; round7.html, decision-panel.html,
 * household-totals.html B2): the family's whole aid story on one page, scoped to every household with
 * a payer share in its requests, both ways (D26).
 */
export default function AidHouseholdPage() {
  const { householdCmId } = useParams()
  const id = Number(householdCmId)
  const valid = Number.isInteger(id) && id > 0
  const year = useYear()
  const asOf = useAidAsOf()
  const page = useAidHouseholdPage(valid ? id : 0)
  const definitions = useAidDefinitions('household')
  const view = useMemo((): AidView => ({ year, asOf: LIVE }), [year])
  // The links carry the as-of the grid's link did, so Back returns to the same view.
  const linkView = useMemo((): AidView => ({ year, asOf }), [year, asOf])
  // The page's one open editor. `exits.beforeLeave(go)` leaves it (saving what is typed) before an
  // exit the page owns: the queue walk's keys and links go through it. Stable for the page's life.
  const exits = useEditorExits()
  const walk = useQueueWalk(valid ? id : 0, linkView, exits.beforeLeave)
  const { hasPermission } = usePermissions()
  const data = page.data
  // CLOSED-SEASONS-DONE (owner ruling NG-01): a closed season's cards draw read-only, and the server refuses its
  // writes. Until the read lands nothing is drawn to work on, so the flag waits for it.
  const closed = data?.season_done === true
  const canWork = hasPermission(Permission.FINANCIAL_AID_CASEWORK) && !closed
  const canApprove = hasPermission(Permission.FINANCIAL_AID_RULES) && !closed
  const missing = !valid || hasStatus(page.error, 404)
  const { hash } = useLocation()
  // The shared family words the approved read sends (owner 2026-10-10); keys spelled out until they load.
  const approvedRules = useAidApprovedRules(null)
  const programNames = useMemo(() => programWords(approvedRules.data), [approvedRules.data])
  // The open tab outlives the body below, which starts afresh on a season change.
  const [keptTab, setKeptTab] = useState<KeptTab | null>(null)
  useScrollToHash()

  return (
    // D33: the mock's 12px between cards at every width.
    <div className="space-y-3">
      {walk && (
        // Owner, sitting B: the Back line takes no top buffer of its own, so season bar → Back line →
        // band reads as the direct-link page plus one tight line.
        <div className="-mt-3">
          <QueueWalkStrip walk={walk} beforeLeave={exits.beforeLeave} />
        </div>
      )}
      <AidPageBand
        // D20: the mock's "$" tile (amber on white/10, the band's own tile).
        icon={DollarSign}
        title={data ? bandTitle(data) : `Household ${householdCmId ?? ''}`}
        lead={data ? bandPeople(data) : undefined}
        subtitle={data ? bandSubtitle(data) : undefined}
        asOf={LIVE}
        closed={closed}
        // OD-08: the band carries the one household's mark. With two or more, each card carries its own (the band
        // names them all, so a mark here would not say which).
        note={
          data && data.households.length < 2 ? (
            <RetiredNote
              retiredAt={data.households[0]?.retired_at}
              adults={data.households[0]?.adults_by_role}
              dark
              className="mt-1"
            />
          ) : undefined
        }
        foot={
          data ? (
            <HouseholdTotals
              totals={data.totals}
              uncovered={uncoveredCost(data)}
              numberOf={definitions.numberOf}
            />
          ) : undefined
        }
      />
      {asOf.kind === 'past' && (
        <p className={TEXT_LOOK.amberNote}>
          {`This page always shows today's figures. The Requests grid can show ${formatLongDate(asOf.date)}.`}
        </p>
      )}
      {missing ? (
        <EmptyPanel
          title={`No aid activity for household ${householdCmId ?? ''} in ${String(year)}.`}
        />
      ) : (
        <QueryGuard
          isLoading={page.isLoading}
          // Decision 33: a failed background refetch keeps what loaded, and the guard says so.
          error={page.error}
          data={data}
          label="household"
          onRetry={() => void page.refetch()}
        >
          {(loaded) => (
            <HouseholdBody
              // A new family or season starts afresh: an open correction holds the old page's figure, and saving it
              // here would write it to this one. The loaded page's own year, so nothing closes before it lands. Only
              // the open tab stays over a season change (keptTab).
              key={`${String(loaded.year)}:${String(loaded.household_cm_id)}`}
              page={loaded}
              view={view}
              canWork={canWork}
              canApprove={canApprove}
              exits={exits}
              programNames={programNames}
              hash={hash}
              keptTab={keptTab}
              onKeepTab={setKeptTab}
            />
          )}
        </QueryGuard>
      )}
      <AidDefinitionNotes surface="household" />
    </div>
  )
}
