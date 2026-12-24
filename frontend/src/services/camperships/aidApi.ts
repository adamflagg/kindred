/**
 * Camperships' reads, the wire only. The server decides every figure (D21); this file builds
 * URLs and turns a non-ok answer into an error that keeps its status. Protected: pass
 * `fetchWithAuth` from `useApiWithAuth()`.
 */
import type {
  ApiAidAcceptedIn,
  ApiAidApplication,
  ApiAidApprovedRules,
  ApiAidAskIn,
  ApiAidBudget,
  ApiAidToday,
  ApiAidTodayWeek,
  ApiAidCancellationIn,
  ApiAidCorrectionIn,
  ApiAidCorrectionOut,
  ApiAidDefinitions,
  ApiAidDiscardDraftIn,
  ApiAidDuplicateIn,
  ApiAidGrid,
  ApiAidCostOverrideIn,
  ApiAidAwardTypeIn,
  ApiAidAwardTypePreview,
  ApiAidAwardTypePreviewIn,
  ApiAidMatchIn,
  ApiAidHeadcountIn,
  ApiAidHoldReleaseIn,
  ApiAidHouseholdPage,
  ApiAidHouseholdShareIn,
  ApiAidJumpIndex,
  ApiAidLeaveLineIn,
  ApiAidManualHoldIn,
  ApiAidPreview,
  ApiAidPlaceLineIn,
  ApiAidPlaceLinesIn,
  ApiAidPlaceOut,
  ApiAidPlacePreview,
  ApiAidPlacePreviewIn,
  ApiAidPostedIn,
  ApiAidPreviewIn,
  ApiAidReclassifyLineIn,
  ApiAidRemaining,
  ApiAidToPlace,
  ApiAidToPlaceWriteOut,
  ApiAidRequestOut,
  ApiAidSources,
  ApiAidHistoryOperationDetail,
  ApiAidHistoryPage,
  ApiAidMakeRulesDraftIn,
  ApiAidMarchFile,
  ApiAidPromotionPreview,
  ApiAidRulesApproveIn,
  ApiAidRulesDraft,
  ApiAidRulesSection,
  ApiAidRulesVersion,
  ApiAidRound3AmountIn,
  ApiAidRound3ApprovalIn,
  ApiAidScenarioDraft,
  ApiAidScenarioEvaluateIn,
  ApiAidScenarioEvaluation,
  ApiAidScenarioFit,
  ApiAidScenarioCompare,
  ApiAidScenarioKeepIn,
  ApiAidScenarioLoadIn,
  ApiAidScenarioOption,
  ApiAidScenarioRenameIn,
  ApiAidScenarioSaveDraftIn,
  ApiAidScenarioSnapshot,
  ApiAidScenarioViewIn,
  ApiAidScenarioWorkspace,
  ApiAidSectionSaveIn,
  ApiAidSectionsSaveIn,
  ApiAidSessionIn,
  ApiAidUnpostIn,
  ApiAidUseFormIn,
  ApiAidUseFormOut,
  ApiAidWriteOut,
  ApiAidFund,
  ApiAidFundIn,
  ApiAidFundSave,
  ApiAidFundStateIn,
  ApiAidFundTerms,
  ApiAidFundTermsIn,
  ApiAidFunds,
  ApiAidFundingSources,
  ApiAidGrantors,
  ApiAidPayerIn,
  ApiAidSourceRow,
  ApiAidLedgerLines,
  ApiAidLedgerTotal,
  ApiAidMoneyLedger,
  ApiAidSummary,
  ApiAidCommitment,
  ApiAidCommitmentIn,
  ApiAidGrants,
  ApiAidPlaceGrantsIn,
  ApiAidPlaceGrantsOut,
  ApiAidWithdrawIn,
  ApiAidCommitteeReport,
  ApiAidPastSeasons,
  ApiAidPrices,
  ApiAidPrograms,
  ApiAidDevelopment,
  ApiAidZip,
  ApiAidReportRequestIds,
  ApiAidStatistics,
} from '../../types/api-types'
import type {
  AddedRequestOut,
  AdditionCreateIn,
  AidOnNoRequestResponse,
  FormChangeReviewedOut,
  FormIntakeResponse,
  FormIntakeSummaryOut,
  FormResponseActionOut,
  FormResponseIgnore,
  FormResponseLink,
  LinkCandidatesOut,
  UnlistedResponse,
} from '../../components/camperships/intake/intakeTypes'
import type { IntakeGapReviewIn, IntakeGapReviewOut } from '../../types/api-generated'
import { ApiError, readErrorDetail, toApiError } from '../apiError'
import type { FetchWithAuth } from '../lodgingApi'

export class AidApiError extends ApiError {}

const BASE = '/api/financial-aid'

function withQuery(path: string, params: Record<string, string>): string {
  const query = new URLSearchParams(params).toString()
  return query ? `${path}?${query}` : path
}

/** The Remaining line (spec §7.3): one figure per pool, live or as of a past day. */
export async function fetchAidRemaining(
  fetchWithAuth: FetchWithAuth,
  year: number,
  asOfParams: Record<string, string>
): Promise<ApiAidRemaining> {
  const response = await fetchWithAuth(
    withQuery(`${BASE}/decisions/${String(year)}/remaining`, asOfParams)
  )
  if (!response.ok)
    throw await toApiError(response, 'Failed to load the Remaining line', AidApiError)
  return (await response.json()) as ApiAidRemaining
}

/** The jump box's index (§3.5): every household with aid activity this season, loaded once. */
export async function fetchAidJumpIndex(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<ApiAidJumpIndex> {
  const response = await fetchWithAuth(`${BASE}/jump-index/${String(year)}`)
  if (!response.ok) throw await toApiError(response, 'Failed to load the jump index', AidApiError)
  return (await response.json()) as ApiAidJumpIndex
}

/** A surface's numbered definition notes (§4.8; D20), from the registry shared with development. */
export async function fetchAidDefinitions(
  fetchWithAuth: FetchWithAuth,
  surface: string
): Promise<ApiAidDefinitions> {
  const response = await fetchWithAuth(withQuery(`${BASE}/definitions`, { surface }))
  if (!response.ok) throw await toApiError(response, 'Failed to load the definitions', AidApiError)
  return (await response.json()) as ApiAidDefinitions
}

/** The Requests grid (§6.1; D21): one row per request, each naming the views it is in; live or as of a past day. */
export async function fetchAidGrid(
  fetchWithAuth: FetchWithAuth,
  year: number,
  asOfParams: Record<string, string>
): Promise<ApiAidGrid> {
  const response = await fetchWithAuth(
    withQuery(`${BASE}/decisions/${String(year)}/grid`, asOfParams)
  )
  if (!response.ok)
    throw await toApiError(response, 'Failed to load the Requests grid', AidApiError)
  return (await response.json()) as ApiAidGrid
}

/** The household page (§6.3; D26): the family's aggregate, its request rows the grid's own. 404: no aid activity. */
export async function fetchAidHouseholdPage(
  fetchWithAuth: FetchWithAuth,
  year: number,
  householdCmId: number
): Promise<ApiAidHouseholdPage> {
  const response = await fetchWithAuth(
    `${BASE}/household-page/${String(year)}/${String(householdCmId)}`
  )
  if (!response.ok)
    throw await toApiError(response, 'Failed to load the household page', AidApiError)
  return (await response.json()) as ApiAidHouseholdPage
}

/** The family's seasons back to 2022, program by program (#3526). A family with none answers empty lists. */
export async function fetchAidPastSeasons(
  fetchWithAuth: FetchWithAuth,
  year: number,
  householdCmId: number
): Promise<ApiAidPastSeasons> {
  const response = await fetchWithAuth(
    `${BASE}/household-page/${String(year)}/${String(householdCmId)}/past-seasons`
  )
  if (!response.ok) throw await toApiError(response, 'Failed to load past seasons', AidApiError)
  return (await response.json()) as ApiAidPastSeasons
}

/**
 * The rows a 409 names when a decided amount moved under a Posted tick. It mirrors `ChangedRowOut`
 * (api/schemas/financial_aid_decisions.py), which reaches the browser only inside a 409's detail,
 * so OpenAPI doesn't generate it.
 */
export interface AidChangedRow {
  readonly request_id: string
  readonly round: number
  readonly confirmed: number
  readonly decided_now: number | null
}

/** A refused Camperships write: the server's sentence, its status, and a 409's moved rows. */
export class AidWriteError extends AidApiError {
  rows: readonly AidChangedRow[] = []
}

/** Whether an error carries this HTTP status (narrow on `.status`, never `instanceof`: apiError.ts). */
export function hasStatus(error: unknown, status: number): boolean {
  return typeof error === 'object' && error !== null && 'status' in error && error.status === status
}

/** FastAPI's detail as one sentence: a string, a 409's `{message}`, or a 422's first `msg`. */
export function writeMessage(detail: unknown): string | null {
  const words = wordsOf(detail)
  // No words at all (an empty string, a bare "Value error, "): the caller's own fallback speaks.
  return words === undefined || words === '' ? null : words
}

function wordsOf(detail: unknown): string | undefined {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const first: unknown = detail[0]
    // Pydantic prefixes a validator's message with "Value error, ": not staff's words (M15).
    return typeof first === 'object' &&
      first !== null &&
      'msg' in first &&
      typeof first.msg === 'string'
      ? first.msg.replace(/^Value error, /, '')
      : undefined
  }
  if (
    typeof detail === 'object' &&
    detail !== null &&
    'message' in detail &&
    typeof detail.message === 'string'
  ) {
    return detail.message
  }
  return undefined
}

function changedRows(detail: unknown): AidChangedRow[] {
  if (
    typeof detail === 'object' &&
    detail !== null &&
    'rows' in detail &&
    Array.isArray(detail.rows)
  ) {
    return detail.rows as AidChangedRow[]
  }
  return []
}

async function toWriteError(response: Response, fallback: string): Promise<AidWriteError> {
  const detail = await readErrorDetail(response)
  const error = new AidWriteError(
    writeMessage(detail) ?? `${fallback} (HTTP ${String(response.status)})`,
    response.status
  )
  error.rows = changedRows(detail)
  return error
}

/**
 * One write (or the preview's POST). A refusal becomes an AidWriteError in the server's words.
 * `body` undefined sends none (a DELETE whose reason rides in the query, slice 3).
 */
async function send<T>(
  fetchWithAuth: FetchWithAuth,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  body: unknown,
  fallback: string,
  signal?: AbortSignal
): Promise<T> {
  const response = await fetchWithAuth(url, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    ...(signal ? { signal } : {}),
  })
  if (!response.ok) throw await toWriteError(response, fallback)
  return (await response.json()) as T
}

/** The editor's line while typing (§4.6; D22): the request priced with the typed amount. Writes nothing. */
export function previewAidEdit(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidPreviewIn,
  signal?: AbortSignal
): Promise<ApiAidPreview> {
  return send<ApiAidPreview>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/preview`,
    body,
    "Couldn't work out the award",
    signal
  )
}

/** A family's ask for Round 2 (an appeal) or Round 3, dated when it arrived (D91). */
export function keyAidAsk(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidAskIn
): Promise<ApiAidWriteOut> {
  return send<ApiAidWriteOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/asks`,
    body,
    "Couldn't save the ask"
  )
}

/** Tick Posted on these rounds, each at the decided amount confirmed (D51, D52). All or nothing: a moved amount is a 409. */
export function tickAidPosted(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidPostedIn
): Promise<ApiAidWriteOut> {
  return send<ApiAidWriteOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/decisions/${String(year)}/posted`,
    body,
    "Couldn't tick Posted"
  )
}

/** Tick (or untick) Accepted on these rounds (D47). All or nothing. */
export function tickAidAccepted(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidAcceptedIn
): Promise<ApiAidWriteOut> {
  return send<ApiAidWriteOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/decisions/${String(year)}/accepted`,
    body,
    "Couldn't tick Accepted"
  )
}

/** Undo a mistaken Posted tick, with its reason. Refused while Accepted is ticked or a later round is posted. */
export function undoAidPosted(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidUnpostIn
): Promise<ApiAidWriteOut> {
  return send<ApiAidWriteOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/decisions/${String(year)}/unposted`,
    body,
    "Couldn't undo the Posted tick"
  )
}

/** A Round 3 amount. The registrar's above the limit waits for finance (D79). */
export function keyAidRound3Amount(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidRound3AmountIn
): Promise<ApiAidWriteOut> {
  return send<ApiAidWriteOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/round3-amount`,
    body,
    "Couldn't save the Round 3 amount"
  )
}

/** Finance approves or refuses a Round 3 waiting on it, with a note (D79). */
export function decideAidRound3(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidRound3ApprovalIn
): Promise<ApiAidWriteOut> {
  return send<ApiAidWriteOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/round3-approval`,
    body,
    "Couldn't decide the Round 3"
  )
}

/** Release a check's hold with a note, or put it back (main spec §10.5). */
export function setAidHoldRelease(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidHoldReleaseIn
): Promise<ApiAidWriteOut> {
  return send<ApiAidWriteOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/hold-release`,
    body,
    "Couldn't change the hold"
  )
}

/** Put the request on hold by hand with a reason, or lift it (§6.3). */
export function setAidManualHold(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidManualHoldIn
): Promise<ApiAidWriteOut> {
  return send<ApiAidWriteOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/manual-hold`,
    body,
    "Couldn't change the hold"
  )
}

/** Set the cost to price the request at with a reason and a note, or clear it (D22). */
export function setAidCostOverride(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidCostOverrideIn
): Promise<ApiAidWriteOut> {
  return send<ApiAidWriteOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/cost-override`,
    body,
    "Couldn't change the cost"
  )
}

/** Record the camp's match on a request's Round 1 (a fund, an amount and a note), or remove it with a 0 amount. */
export function recordAidMatch(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidMatchIn
): Promise<ApiAidWriteOut> {
  return send<ApiAidWriteOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/match`,
    body,
    "Couldn't save the match"
  )
}

/** Mark a request with a full-cost award type from the rules, or take the mark off with a null type (CS-5). */
export function setAidAwardType(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidAwardTypeIn
): Promise<ApiAidWriteOut> {
  return send<ApiAidWriteOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/award-type`,
    body,
    "Couldn't save the award type"
  )
}

/** Round 1 as it stands and as the picked award type would price it (CS-5). Writes nothing. */
export function previewAidAwardType(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidAwardTypePreviewIn,
  signal?: AbortSignal
): Promise<ApiAidAwardTypePreview> {
  return send<ApiAidAwardTypePreview>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/award-type/preview`,
    body,
    "Couldn't work out Round 1",
    signal
  )
}

/** Cancel with one of D141's reasons, give CampMinder's cancellation its reason, or reopen (D101). */
export function setAidCancellation(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidCancellationIn
): Promise<ApiAidWriteOut> {
  return send<ApiAidWriteOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/cancellation`,
    body,
    "Couldn't save the cancellation"
  )
}

/** A household's application, with its intake requests (§6.3 casework forms). 404: no application. */
export async function fetchAidApplication(
  fetchWithAuth: FetchWithAuth,
  year: number,
  householdCmId: number
): Promise<ApiAidApplication> {
  const response = await fetchWithAuth(
    `${BASE}/applications/${String(year)}/${String(householdCmId)}`
  )
  if (!response.ok) throw await toApiError(response, 'Failed to load the application', AidApiError)
  return (await response.json()) as ApiAidApplication
}

/** Correct an answer (main spec §9.3). `new_value: null` (or left out) goes back to the form's figure; an empty string is refused (422). */
export function addAidCorrection(
  fetchWithAuth: FetchWithAuth,
  year: number,
  householdCmId: number,
  body: ApiAidCorrectionIn
): Promise<ApiAidCorrectionOut> {
  return send<ApiAidCorrectionOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/applications/${String(year)}/${String(householdCmId)}/corrections`,
    body,
    "Couldn't save the correction"
  )
}

/**
 * Use X's Form (#3021): one camper's form answers every question the household's forms disagree on,
 * as one operation of ordinary corrections. A 422 says why in words safe to show.
 */
export function applyAidForm(
  fetchWithAuth: FetchWithAuth,
  year: number,
  householdCmId: number,
  body: ApiAidUseFormIn
): Promise<ApiAidUseFormOut> {
  return send<ApiAidUseFormOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/applications/${String(year)}/${String(householdCmId)}/use-form`,
    body,
    "Couldn't use the form"
  )
}

/** One household's share, as a percentage (the form sends no dollar amount; the server fills the other of two shares; main spec §9.2). */
export function setAidHouseholdShare(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  householdCmId: number,
  body: ApiAidHouseholdShareIn
): Promise<ApiAidRequestOut> {
  return send<ApiAidRequestOut>(
    fetchWithAuth,
    'PUT',
    `${BASE}/requests/${requestId}/payer-shares/${String(householdCmId)}`,
    body,
    "Couldn't set the share"
  )
}

/** Settle a request's session (main spec §9.1). */
export function resolveAidSession(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidSessionIn
): Promise<ApiAidRequestOut> {
  return send<ApiAidRequestOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/session`,
    body,
    "Couldn't settle the session"
  )
}

/** Mark a request the duplicate of the one kept (main spec §9.2). */
export function markAidDuplicate(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidDuplicateIn
): Promise<ApiAidRequestOut> {
  return send<ApiAidRequestOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${requestId}/duplicate`,
    body,
    "Couldn't mark the duplicate"
  )
}

/** A Family Camp headcount (main spec §8). */
export function setAidHeadcount(
  fetchWithAuth: FetchWithAuth,
  requestId: string,
  body: ApiAidHeadcountIn
): Promise<ApiAidRequestOut> {
  return send<ApiAidRequestOut>(
    fetchWithAuth,
    'PUT',
    `${BASE}/requests/${requestId}/headcount`,
    body,
    "Couldn't set the headcount"
  )
}

/** Rounds & budget (spec §7.2): pools × rounds, the strip, below the line and forward demand; live or a past day. */
export async function fetchAidBudget(
  fetchWithAuth: FetchWithAuth,
  year: number,
  asOfParams: Record<string, string>
): Promise<ApiAidBudget> {
  const response = await fetchWithAuth(
    withQuery(`${BASE}/decisions/${String(year)}/budget`, asOfParams)
  )
  if (!response.ok) throw await toApiError(response, 'Failed to load Rounds & budget', AidApiError)
  return (await response.json()) as ApiAidBudget
}

/** Today's one read (spec 2026-10-10 §9): the sections follow the caller's permissions. Live only (D20). */
export async function fetchAidToday(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<ApiAidToday> {
  const response = await fetchWithAuth(`${BASE}/today/${String(year)}`)
  if (!response.ok) throw await toApiError(response, 'Failed to load Today', AidApiError)
  return (await response.json()) as ApiAidToday
}

/** Today's This week column (spec 2026-10-10 §8): figures against last week and the feed. Live only. */
export async function fetchAidTodayWeek(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<ApiAidTodayWeek> {
  const response = await fetchWithAuth(`${BASE}/today/${String(year)}/week`)
  if (!response.ok) throw await toApiError(response, 'Failed to load this week', AidApiError)
  return (await response.json()) as ApiAidTodayWeek
}

/**
 * The approved rules, read only (spec §7.5; D76): for everyone with view. With `version` (a receipt's
 * link) that version alone; without it, each section as it prices the season. 404: none approved yet.
 */
export async function fetchAidApprovedRules(
  fetchWithAuth: FetchWithAuth,
  year: number,
  version: number | null
): Promise<ApiAidApprovedRules> {
  const response = await fetchWithAuth(
    withQuery(
      `${BASE}/rules/${String(year)}/approved`,
      version === null ? {} : { version: String(version) }
    )
  )
  if (!response.ok) throw await toApiError(response, 'Failed to load the rules', AidApiError)
  return (await response.json()) as ApiAidApprovedRules
}

/** The rules draft, section by section with its changes (spec §7.5; D39): `rules` only. 404: no rules yet. */
export async function fetchAidRulesDraft(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<ApiAidRulesDraft> {
  const response = await fetchWithAuth(`${BASE}/rules/${String(year)}/draft`)
  if (!response.ok) throw await toApiError(response, 'Failed to load the rules draft', AidApiError)
  return (await response.json()) as ApiAidRulesDraft
}

/**
 * Season › History (spec §7.6; D49): one page of the season's log, one line per operation, newest
 * first. `query` is the page's filters in the router's names (historyModel's `historyQuery`).
 */
export async function fetchAidHistory(
  fetchWithAuth: FetchWithAuth,
  year: number,
  query: Readonly<Record<string, string>>
): Promise<ApiAidHistoryPage> {
  const response = await fetchWithAuth(withQuery(`${BASE}/history/${String(year)}`, { ...query }))
  if (!response.ok) throw await toApiError(response, 'Failed to load the history', AidApiError)
  return (await response.json()) as ApiAidHistoryPage
}

/** One operation's rows with their field-level diffs, as recorded. 404: not in this season's log, or a rules one without `rules`. */
export async function fetchAidHistoryOperation(
  fetchWithAuth: FetchWithAuth,
  year: number,
  operationId: string
): Promise<ApiAidHistoryOperationDetail> {
  const response = await fetchWithAuth(
    `${BASE}/history/${String(year)}/operations/${encodeURIComponent(operationId)}`
  )
  if (!response.ok) throw await toApiError(response, 'Failed to load the operation', AidApiError)
  return (await response.json()) as ApiAidHistoryOperationDetail
}

const scenarios = (year: number) => `${BASE}/scenarios/${String(year)}`

/** Your scenario draft, every kept option, and the frozen snapshot they run on (spec §7.4; D38): `rules`. */
export async function fetchAidScenarios(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<ApiAidScenarioWorkspace> {
  const response = await fetchWithAuth(scenarios(year))
  if (!response.ok) throw await toApiError(response, 'Failed to load the scenarios', AidApiError)
  return (await response.json()) as ApiAidScenarioWorkspace
}

/** Freeze the season's applications for scenarios; nothing is written when they haven't moved (§7.4). */
export function freezeAidScenarioSeason(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<ApiAidScenarioSnapshot> {
  return send<ApiAidScenarioSnapshot>(
    fetchWithAuth,
    'POST',
    `${scenarios(year)}/snapshot`,
    {},
    "Couldn't freeze the applications"
  )
}

/** A document priced on the frozen season with the sliders applied; records nothing (the live figures). */
export function evaluateAidScenario(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidScenarioEvaluateIn,
  signal?: AbortSignal
): Promise<ApiAidScenarioEvaluation> {
  return send<ApiAidScenarioEvaluation>(
    fetchWithAuth,
    'POST',
    `${scenarios(year)}/evaluate`,
    body,
    "Couldn't work out the scenario",
    signal
  )
}

/** A released setting: your draft becomes this document, recorded in the trail (D38). */
export function saveAidScenarioDraft(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidScenarioSaveDraftIn
): Promise<ApiAidScenarioDraft> {
  return send<ApiAidScenarioDraft>(
    fetchWithAuth,
    'PUT',
    `${scenarios(year)}/draft`,
    body,
    "Couldn't record the setting"
  )
}

/** A kept option or a trail row into your draft; recorded, so nothing is lost (D38). */
export function loadAidScenarioDraft(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidScenarioLoadIn
): Promise<ApiAidScenarioDraft> {
  return send<ApiAidScenarioDraft>(
    fetchWithAuth,
    'POST',
    `${scenarios(year)}/draft/load`,
    body,
    "Couldn't load it"
  )
}

/** Keep your draft: a variant under its starting point, or a new starting point (two levels, D38). */
export function keepAidScenario(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidScenarioKeepIn
): Promise<ApiAidScenarioOption> {
  return send<ApiAidScenarioOption>(
    fetchWithAuth,
    'POST',
    `${scenarios(year)}/keep`,
    body,
    "Couldn't keep the draft"
  )
}

/** Which requests a compare counts (D138): every frozen one, those by the Round 1 deadline, or by a date. */
export type AidRequestSet =
  | { readonly kind: 'all' }
  | { readonly kind: 'deadline' }
  | { readonly kind: 'date'; readonly date: string }

/** Which requests a read counts (D138), as the evaluate and fit bodies say it. */
export function requestSetBody(set: AidRequestSet): {
  through_round1_deadline?: boolean
  received_through?: string
} {
  if (set.kind === 'deadline') return { through_round1_deadline: true }
  if (set.kind === 'date') return { received_through: set.date }
  return {}
}

export const setKey = (set: AidRequestSet) => (set.kind === 'date' ? `date:${set.date}` : set.kind)

/** What Compare asks for (§S11.2): kept codes, the built-in columns, the draft and last season, on a request set. */
export interface CompareQuery {
  readonly codes: readonly string[]
  readonly requestSet: AidRequestSet
  readonly lastSeason: boolean
  readonly rules: boolean
  readonly lastRules: boolean
  readonly draft: boolean
  /** Posted ▾: every column priced as if nothing were posted (owner, 2026-10-10). */
  readonly asIfUnposted: boolean
}

export const compareKey = (query: CompareQuery) =>
  [
    query.codes.join(','),
    setKey(query.requestSet),
    query.lastSeason,
    query.rules,
    query.lastRules,
    query.draft,
    query.asIfUnposted,
  ].join('|')

/** Rename a kept option (§S11.1): everyone with `rules` sees it. */
export function renameAidScenarioOption(
  fetchWithAuth: FetchWithAuth,
  year: number,
  code: string,
  body: ApiAidScenarioRenameIn
): Promise<ApiAidScenarioOption> {
  return send<ApiAidScenarioOption>(
    fetchWithAuth,
    'PATCH',
    `${scenarios(year)}/options/${encodeURIComponent(code)}`,
    body,
    "Couldn't rename it"
  )
}

/**
 * Your draft first, beside up to four kept options, on the current snapshot (spec §7.4; D38), on a
 * request set when asked (D138); with last season's posted money beside them on `lastSeason` (RPT-17), and the
 * built-in columns (the rules in effect, last season's rules) when asked (§S11.2).
 */
export async function fetchAidScenarioCompare(
  fetchWithAuth: FetchWithAuth,
  year: number,
  compare: CompareQuery
): Promise<ApiAidScenarioCompare> {
  const query = new URLSearchParams()
  for (const code of compare.codes) query.append('codes', code)
  if (compare.requestSet.kind === 'deadline') query.set('through_round1_deadline', 'true')
  if (compare.requestSet.kind === 'date') query.set('received_through', compare.requestSet.date)
  if (compare.lastSeason) query.set('last_season', 'true')
  if (compare.rules) query.set('rules', 'true')
  if (compare.lastRules) query.set('last_rules', 'true')
  if (!compare.draft) query.set('draft', 'false')
  if (compare.asIfUnposted) query.set('as_if_unposted', 'true')
  const search = query.toString()
  const response = await fetchWithAuth(`${scenarios(year)}/compare${search ? `?${search}` : ''}`)
  if (!response.ok) throw await toApiError(response, 'Failed to compare', AidApiError)
  return (await response.json()) as ApiAidScenarioCompare
}

/**
 * The tier shift that uses Round 1's allocation: the total row's Round 1 Remaining (it also counts
 * money on programs with no pool; §7.4; D119; fit.py), naming the tightest pool as information. Records nothing: "Use it" records the document.
 * `as_if_unposted` fits across every request; regular, a posted Round 1 stands and only the rest move.
 */
export function fitAidScenario(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidScenarioViewIn
): Promise<ApiAidScenarioFit> {
  return send<ApiAidScenarioFit>(
    fetchWithAuth,
    'POST',
    `${scenarios(year)}/fit-to-budget`,
    body,
    "Couldn't fit to budget"
  )
}

/** "Make A1 the rules draft": each section it changes, old → new, and whose edit it would replace (D39). */
export async function fetchAidPromotionPreview(
  fetchWithAuth: FetchWithAuth,
  year: number,
  code: string
): Promise<ApiAidPromotionPreview> {
  const response = await fetchWithAuth(`${scenarios(year)}/options/${code}/rules-draft`)
  if (!response.ok) throw await toApiError(response, "Couldn't look at the changes", AidApiError)
  return (await response.json()) as ApiAidPromotionPreview
}

/**
 * Copy a kept option's changed sections into the rules draft (D39); each then goes through approval.
 * 409 when the rules draft moved on since the preview, or a replaced edit wasn't confirmed by its token.
 */
export function makeAidRulesDraft(
  fetchWithAuth: FetchWithAuth,
  year: number,
  code: string,
  body: ApiAidMakeRulesDraftIn
): Promise<ApiAidRulesDraft> {
  return send<ApiAidRulesDraft>(
    fetchWithAuth,
    'POST',
    `${scenarios(year)}/options/${code}/rules-draft`,
    body,
    "Couldn't make it the rules draft"
  )
}

/** A rules write's body, carrying a done season's unlock reason (spec §11.3) only when there is one. */
function withReason<B extends object>(body: B, pastSeasonReason: string | null): B {
  return pastSeasonReason === null ? body : { ...body, past_season_reason: pastSeasonReason }
}

/**
 * One section editor's save into the rules draft (spec §7.5; D39). It lands in a new version when it
 * would change approved rules in use (`branched_from`). 409 (G6) when the section changed since the
 * editor opened (`expected_fingerprint`), or the version is no longer the latest: nothing is written.
 */
export function saveAidRulesSection(
  fetchWithAuth: FetchWithAuth,
  year: number,
  section: ApiAidRulesSection,
  body: ApiAidSectionSaveIn,
  pastSeasonReason: string | null = null
): Promise<ApiAidRulesDraft> {
  return send<ApiAidRulesDraft>(
    fetchWithAuth,
    'PUT',
    `${BASE}/rules/${String(year)}/sections/${section}`,
    withReason(body, pastSeasonReason),
    "Couldn't save the section"
  )
}

/** Programs and costs' one Save (spec §15.6): several sections as one logged operation. 409 when a named section moved. */
export function saveAidRulesSections(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidSectionsSaveIn,
  pastSeasonReason: string | null = null
): Promise<ApiAidRulesDraft> {
  return send<ApiAidRulesDraft>(
    fetchWithAuth,
    'PUT',
    `${BASE}/rules/${String(year)}/sections`,
    withReason(body, pastSeasonReason),
    "Couldn't save the card"
  )
}

/**
 * Approve sections of `version` as one logged operation, the note naming the approving body (D39).
 * 409 (G6) when `version` is no longer the rules draft, or a section changed under the approval.
 */
export function approveAidRules(
  fetchWithAuth: FetchWithAuth,
  year: number,
  version: number,
  body: ApiAidRulesApproveIn,
  pastSeasonReason: string | null = null
): Promise<ApiAidRulesVersion> {
  return send<ApiAidRulesVersion>(
    fetchWithAuth,
    'POST',
    `${BASE}/rules/${String(year)}/versions/${String(version)}/approve`,
    withReason(body, pastSeasonReason),
    "Couldn't approve the sections"
  )
}

/**
 * Throw the rules draft away (owner 2026-10-08): every version newer than the one in effect is marked discarded, and
 * the answer is the draft read, back on the version in effect. 409 when the draft moved on since `base_version`, holds
 * an approval made since it started, or there is nothing to go back to.
 */
export function discardAidRulesDraft(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidDiscardDraftIn,
  pastSeasonReason: string | null = null
): Promise<ApiAidRulesDraft> {
  return send<ApiAidRulesDraft>(
    fetchWithAuth,
    'POST',
    `${BASE}/rules/${String(year)}/draft/discard`,
    withReason(body, pastSeasonReason),
    "Couldn't discard the rules draft"
  )
}

/** Version 1 of an empty season, copied from last season's rules, every section a draft (§7.5). 409 when the season already has rules. */
export function startAidRulesFromLastYear(
  fetchWithAuth: FetchWithAuth,
  year: number,
  pastSeasonReason: string | null = null
): Promise<ApiAidRulesVersion> {
  return send<ApiAidRulesVersion>(
    fetchWithAuth,
    'POST',
    `${BASE}/rules/${String(year)}/start-from-last-year`,
    withReason({}, pastSeasonReason),
    "Couldn't start the season's rules"
  )
}

/** Money › To place (spec §8.1; D12, D58): the camp-aid lines no single request takes, by reason; one household page's part of it (D26). */
export async function fetchAidToPlace(
  fetchWithAuth: FetchWithAuth,
  year: number,
  householdCmId: number | null
): Promise<ApiAidToPlace> {
  const params: Record<string, string> =
    householdCmId === null ? {} : { household_cm_id: String(householdCmId) }
  const response = await fetchWithAuth(withQuery(`${BASE}/money/${String(year)}/to-place`, params))
  if (!response.ok) throw await toApiError(response, 'Failed to load To place', AidApiError)
  return (await response.json()) as ApiAidToPlace
}

const toPlaceLine = (year: number, transactionCmId: number) =>
  `${BASE}/money/${String(year)}/to-place/${String(transactionCmId)}`

/** Confirm (one part) or Split (several) one line, with the Posted ticks it makes, as one operation (D12, D81). */
export function placeAidLine(
  fetchWithAuth: FetchWithAuth,
  year: number,
  transactionCmId: number,
  body: ApiAidPlaceLineIn
): Promise<ApiAidPlaceOut> {
  return send<ApiAidPlaceOut>(
    fetchWithAuth,
    'POST',
    `${toPlaceLine(year, transactionCmId)}/place`,
    body,
    "Couldn't place the line"
  )
}

/** Confirm several lines at once (D16), all or nothing, as one operation. At most 200 lines. */
export function placeAidLines(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidPlaceLinesIn
): Promise<ApiAidPlaceOut> {
  return send<ApiAidPlaceOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/money/${String(year)}/to-place/place`,
    body,
    "Couldn't place the lines"
  )
}

/** Leave a line at family level, with a note (D58). */
export function leaveAidLine(
  fetchWithAuth: FetchWithAuth,
  year: number,
  transactionCmId: number,
  body: ApiAidLeaveLineIn
): Promise<ApiAidToPlaceWriteOut> {
  return send<ApiAidToPlaceWriteOut>(
    fetchWithAuth,
    'POST',
    `${toPlaceLine(year, transactionCmId)}/leave`,
    body,
    "Couldn't leave the line at family level"
  )
}

/** Reopen a line left at family level; the reason rides in the query (the route's DELETE). */
export function reopenAidLine(
  fetchWithAuth: FetchWithAuth,
  year: number,
  transactionCmId: number,
  reason: string
): Promise<ApiAidToPlaceWriteOut> {
  return send<ApiAidToPlaceWriteOut>(
    fetchWithAuth,
    'DELETE',
    withQuery(`${toPlaceLine(year, transactionCmId)}/leave`, { reason }),
    undefined,
    "Couldn't reopen the line"
  )
}

/** Reclassify a line as another aid source, with a reason (D104; `rules`). The next ledger sync applies it. */
export function reclassifyAidLine(
  fetchWithAuth: FetchWithAuth,
  year: number,
  transactionCmId: number,
  body: ApiAidReclassifyLineIn
): Promise<ApiAidToPlaceWriteOut> {
  return send<ApiAidToPlaceWriteOut>(
    fetchWithAuth,
    'POST',
    `${toPlaceLine(year, transactionCmId)}/reclassify`,
    body,
    "Couldn't reclassify the line"
  )
}

/**
 * What placing these parts on one line would mark posted, lock and withhold (slice 3 ask 8, #2975),
 * worked out by the plan the write runs. Writes nothing; refuses (4xx, the server's sentence) as the
 * write would. `casework`.
 */
export function previewAidPlacement(
  fetchWithAuth: FetchWithAuth,
  year: number,
  transactionCmId: number,
  body: ApiAidPlacePreviewIn
): Promise<ApiAidPlacePreview> {
  return send<ApiAidPlacePreview>(
    fetchWithAuth,
    'POST',
    `${toPlaceLine(year, transactionCmId)}/preview`,
    body,
    "Couldn't work out what placing this would do"
  )
}

/**
 * The CampMinder description registry (spec §8.1; D58, D100): every description, classified or not,
 * with this season's lines and $ (`?year=`). `view` or `grantors` (router `_VIEW_OR_GRANTORS`).
 */
export async function fetchAidSources(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<ApiAidSources> {
  const response = await fetchWithAuth(withQuery(`${BASE}/sources`, { year: String(year) }))
  if (!response.ok) throw await toApiError(response, 'Failed to load the sources', AidApiError)
  return (await response.json()) as ApiAidSources
}

/**
 * Who pays a CampMinder line (who-pays spec §5, §9): a live fund's key, `not_aid` or `""`, with an optional note.
 * Finance (`rules`) may pick any; development (`grantors`) an outside fund or Not aid, and never moves a line off a
 * camp-side fund: the server refuses the rest (403). Any other refusal is a 422 with its words.
 */
export function setAidSourcePayer(
  fetchWithAuth: FetchWithAuth,
  sourceId: string,
  body: ApiAidPayerIn
): Promise<ApiAidSourceRow> {
  return send<ApiAidSourceRow>(
    fetchWithAuth,
    'PUT',
    `${BASE}/sources/${sourceId}/payer`,
    body,
    "Couldn't save who pays"
  )
}

/**
 * The grantor directory (§8.2; D160), `view` or `grantors`. Retired grantors only when asked
 * (pickers never offer one); `year` adds each grantor's grants and $ that season (`season`).
 */
export async function fetchAidGrantors(
  fetchWithAuth: FetchWithAuth,
  { includeRetired, year }: { readonly includeRetired: boolean; readonly year: number | null }
): Promise<ApiAidGrantors> {
  const params: Record<string, string> = {
    ...(includeRetired ? { include_retired: 'true' } : {}),
    ...(year === null ? {} : { year: String(year) }),
  }
  const response = await fetchWithAuth(withQuery(`${BASE}/grantors`, params))
  if (!response.ok) throw await toApiError(response, 'Failed to load the grantors', AidApiError)
  return (await response.json()) as ApiAidGrantors
}

/** Funding sources (D100): each outside source's reporting group under `year`'s pools, and the pools. `view` or `summary`. */
export async function fetchAidFundingSources(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<ApiAidFundingSources> {
  const response = await fetchWithAuth(`${BASE}/reports/${String(year)}/funding-sources`)
  if (!response.ok)
    throw await toApiError(response, 'Failed to load the program groups', AidApiError)
  return (await response.json()) as ApiAidFundingSources
}

/** Every fund, the camp's own and archived ones included, with its terms for `year` (who-pays spec §5). `view` or `grantors`. */
export async function fetchAidFunds(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<ApiAidFunds> {
  const response = await fetchWithAuth(withQuery(`${BASE}/funds`, { year: String(year) }))
  if (!response.ok) throw await toApiError(response, 'Failed to load the funders', AidApiError)
  return (await response.json()) as ApiAidFunds
}

const fundPath = (key: string) => `${BASE}/funds/${encodeURIComponent(key)}`

/** A new fund, its side and its first terms (read by every season). A camp-side fund is `rules` only (§9). */
export function createAidFund(
  fetchWithAuth: FetchWithAuth,
  body: ApiAidFundIn
): Promise<ApiAidFund> {
  return send<ApiAidFund>(fetchWithAuth, 'POST', `${BASE}/funds`, body, "Couldn't save the funder")
}

/** A fund's name and notes, for every season. */
export function saveAidFund(
  fetchWithAuth: FetchWithAuth,
  key: string,
  body: ApiAidFundSave
): Promise<ApiAidFund> {
  return send<ApiAidFund>(fetchWithAuth, 'PUT', fundPath(key), body, "Couldn't save the funder")
}

/**
 * What a fund is in `year` only (later seasons that inherited keep what they read). A patch: send only the changed
 * fields, since an omitted one keeps its stored value (`termsPatch`). A side change is `rules` only.
 */
export function saveAidFundTerms(
  fetchWithAuth: FetchWithAuth,
  key: string,
  year: number,
  body: ApiAidFundTermsIn
): Promise<ApiAidFundTerms> {
  return send<ApiAidFundTerms>(
    fetchWithAuth,
    'PUT',
    `${fundPath(key)}/terms/${String(year)}`,
    body,
    "Couldn't save the funder's settings"
  )
}

/** Archive a fund: hidden from the pickers, kept for history. Refused while a line it pays has money this season. */
export function archiveAidFund(
  fetchWithAuth: FetchWithAuth,
  key: string,
  body: ApiAidFundStateIn
): Promise<ApiAidFund> {
  return send<ApiAidFund>(
    fetchWithAuth,
    'POST',
    `${fundPath(key)}/archive`,
    body,
    "Couldn't archive the funder"
  )
}

/** Bring an archived fund back into the pickers. */
export function restoreAidFund(
  fetchWithAuth: FetchWithAuth,
  key: string,
  body: ApiAidFundStateIn
): Promise<ApiAidFund> {
  return send<ApiAidFund>(
    fetchWithAuth,
    'POST',
    `${fundPath(key)}/restore`,
    body,
    "Couldn't restore the funder"
  )
}

/** What CampMinder posted this season by program and source family, live or by a past day (F10). `view`. */
export async function fetchAidSummary(
  fetchWithAuth: FetchWithAuth,
  year: number,
  asOf: string | null
): Promise<ApiAidSummary> {
  const params: Record<string, string> = {
    year: String(year),
    ...(asOf === null ? {} : { as_of: asOf }),
  }
  const response = await fetchWithAuth(withQuery(`${BASE}/summary`, params))
  if (!response.ok)
    throw await toApiError(response, 'Failed to load the posted totals', AidApiError)
  return (await response.json()) as ApiAidSummary
}

/** Money › Ledger's family rows (§8.1; D26, D151): one row per family, live or a past day, filtered by the server. `view`. */
export async function fetchAidMoneyLedger(
  fetchWithAuth: FetchWithAuth,
  year: number,
  params: Readonly<Record<string, string>>
): Promise<ApiAidMoneyLedger> {
  const response = await fetchWithAuth(
    withQuery(`${BASE}/money/${String(year)}/ledger`, { ...params })
  )
  if (!response.ok) throw await toApiError(response, 'Failed to load the Ledger', AidApiError)
  return (await response.json()) as ApiAidMoneyLedger
}

/** The lines behind one of the Ledger's two totals, under the same filters and day (owner ruling F). `view`. */
export async function fetchAidLedgerLines(
  fetchWithAuth: FetchWithAuth,
  year: number,
  total: ApiAidLedgerTotal,
  params: Readonly<Record<string, string>>
): Promise<ApiAidLedgerLines> {
  const response = await fetchWithAuth(
    withQuery(`${BASE}/money/${String(year)}/ledger/lines`, { total, ...params })
  )
  if (!response.ok)
    throw await toApiError(response, 'Failed to load the lines behind the total', AidApiError)
  return (await response.json()) as ApiAidLedgerLines
}

/**
 * Grants (spec §8.2; D55): the Register, Needs attention's groups and Expected, in one read. Live
 * only. `offsets: false` skips the season's pricing (router: "a commitment edit's fresh read"): the
 * shares then carry no round, so it never stands in for the Register's read.
 */
export async function fetchAidGrants(
  fetchWithAuth: FetchWithAuth,
  year: number,
  { offsets }: { readonly offsets: boolean }
): Promise<ApiAidGrants> {
  const params: Record<string, string> = offsets ? {} : { offsets: 'false' }
  const response = await fetchWithAuth(withQuery(`${BASE}/grants/${String(year)}`, params))
  if (!response.ok) throw await toApiError(response, 'Failed to load the grants', AidApiError)
  return (await response.json()) as ApiAidGrants
}

/** Confirm grant lines' campers, one or many (D16, D126): all or nothing, one operation. */
export function placeAidGrants(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidPlaceGrantsIn
): Promise<ApiAidPlaceGrantsOut> {
  return send<ApiAidPlaceGrantsOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/grants/${String(year)}/placements`,
    body,
    "Couldn't place the grant"
  )
}

/** Record a grant committed but not yet posted (D55). It counts from now (D116). */
export function createAidCommitment(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: ApiAidCommitmentIn
): Promise<ApiAidCommitment> {
  return send<ApiAidCommitment>(
    fetchWithAuth,
    'POST',
    `${BASE}/grants/${String(year)}/commitments`,
    body,
    "Couldn't record the commitment"
  )
}

/** Save a whole commitment (the route replaces it, note and date included). */
export function saveAidCommitment(
  fetchWithAuth: FetchWithAuth,
  year: number,
  commitmentId: string,
  body: ApiAidCommitmentIn
): Promise<ApiAidCommitment> {
  return send<ApiAidCommitment>(
    fetchWithAuth,
    'PUT',
    `${BASE}/grants/${String(year)}/commitments/${commitmentId}`,
    body,
    "Couldn't save the commitment"
  )
}

/** Withdraw a commitment, with a reason (logged). */
export function withdrawAidCommitment(
  fetchWithAuth: FetchWithAuth,
  year: number,
  commitmentId: string,
  body: ApiAidWithdrawIn
): Promise<ApiAidCommitment> {
  return send<ApiAidCommitment>(
    fetchWithAuth,
    'POST',
    `${BASE}/grants/${String(year)}/commitments/${commitmentId}/withdraw`,
    body,
    "Couldn't withdraw the commitment"
  )
}

/**
 * The March file's rows (spec §8.3; D73; S3-7; `casework`): one per payer share of each Round 1 offer,
 * and the count of $0 Round 1 offers left out (ruling E). Reads only; changes nothing.
 */
export async function fetchAidMarchFile(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<ApiAidMarchFile> {
  const response = await fetchWithAuth(`${BASE}/decisions/${String(year)}/march-file`)
  if (!response.ok) throw await toApiError(response, "Couldn't make the March file", AidApiError)
  return (await response.json()) as ApiAidMarchFile
}

// --- Reports (slice 4; spec §9) -----------------------------------------------------------------

/**
 * One Reports read (spec §9; D21): a GET with its query. A refusal keeps its status and the server's
 * sentence (a 422 names a control the season can't take), so the page can show it beside the control.
 */
async function fetchAidReport<T>(
  fetchWithAuth: FetchWithAuth,
  path: string,
  params: Readonly<Record<string, string>>,
  fallback: string
): Promise<T> {
  const response = await fetchWithAuth(withQuery(`${BASE}/reports/${path}`, { ...params }))
  if (!response.ok) throw await toApiError(response, fallback, AidApiError)
  return (await response.json()) as T
}

/** Reports › Statistics (§9.2): one award table × round, the reporting controls and the as-of in `params`. `view`. */
export function fetchAidStatistics(
  fetchWithAuth: FetchWithAuth,
  year: number,
  params: Readonly<Record<string, string>>
): Promise<ApiAidStatistics> {
  return fetchAidReport<ApiAidStatistics>(
    fetchWithAuth,
    `${String(year)}/statistics`,
    params,
    'Failed to load Statistics'
  )
}

/** Reports › Programs (§9.3, RPT-11): sessions by pool, the request set and the as-of in `params`. `view`. */
export function fetchAidPrograms(
  fetchWithAuth: FetchWithAuth,
  year: number,
  params: Readonly<Record<string, string>>
): Promise<ApiAidPrograms> {
  return fetchAidReport<ApiAidPrograms>(
    fetchWithAuth,
    `${String(year)}/programs`,
    params,
    'Failed to load the session table'
  )
}

/** The committee's year-over-year tables (§9.7), seasons 2022 → `year`; live only. `view`. */
export function fetchAidCommitteeReport(
  fetchWithAuth: FetchWithAuth,
  year: number,
  params: Readonly<Record<string, string>>
): Promise<ApiAidCommitteeReport> {
  return fetchAidReport<ApiAidCommitteeReport>(
    fetchWithAuth,
    `${String(year)}/committee`,
    params,
    "Failed to load the committee's tables"
  )
}

/** Prices beside aid (kindred#3668), seasons 2022 → `year`; live only. `view`. */
export function fetchAidPricesReport(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<ApiAidPrices> {
  return fetchAidReport<ApiAidPrices>(
    fetchWithAuth,
    `${String(year)}/prices`,
    {},
    'Failed to load prices beside aid'
  )
}

/**
 * The requests behind one Statistics or Programs count (D20; #2974): `GET /reports/{year}/{report}/requests`
 * with the count's address (the same chips, basis and reporting control as its read) and the grid's as-of.
 * `view` only: development's summary never sees a request (D65).
 */
export function fetchAidReportRequests(
  fetchWithAuth: FetchWithAuth,
  year: number,
  report: 'statistics' | 'programs',
  params: Readonly<Record<string, string>>
): Promise<ApiAidReportRequestIds> {
  return fetchAidReport<ApiAidReportRequestIds>(
    fetchWithAuth,
    `${String(year)}/${report}/requests`,
    params,
    "Couldn't read the requests behind that count"
  )
}

/**
 * Reports › Development (§9.4): every line by group, seasons from 2019 as columns. `view` or `summary` (D65).
 * `column` asks for one on-demand dated column, `<season>:<YYYY-MM-DD>`, returned among `columns`;
 * the server saves nothing.
 */
export function fetchAidDevelopment(
  fetchWithAuth: FetchWithAuth,
  year: number,
  column?: string
): Promise<ApiAidDevelopment> {
  return fetchAidReport<ApiAidDevelopment>(
    fetchWithAuth,
    `${String(year)}/development`,
    column === undefined ? {} : { column },
    'Failed to load the Development report'
  )
}

/**
 * ZIP codes (§9.4, D90; owner ruling C): `group` is a pool key of the season's rules or `all`;
 * omitted, the server serves the summer group. An unknown group is a 422. `view` or `summary`.
 */
export function fetchAidZip(
  fetchWithAuth: FetchWithAuth,
  year: number,
  params: Readonly<Record<string, string>>
): Promise<ApiAidZip> {
  return fetchAidReport<ApiAidZip>(
    fetchWithAuth,
    `${String(year)}/development/zip`,
    params,
    'Failed to load the ZIP codes'
  )
}

// --- Requests › Form intake (PR 3; spec 71 §2.4) -------------------------------------------------

async function fetchAidIntake<T>(
  fetchWithAuth: FetchWithAuth,
  path: string,
  fallback: string,
  params: Record<string, string> = {}
): Promise<T> {
  const response = await fetchWithAuth(withQuery(`${BASE}/intake/${path}`, params))
  if (!response.ok) throw await toApiError(response, fallback, AidApiError)
  return (await response.json()) as T
}

/** Every Form intake row for the season, the filter counts and the side figures (`view`). */
export function fetchAidIntakeForms(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<FormIntakeResponse> {
  return fetchAidIntake(fetchWithAuth, `${String(year)}/forms`, 'Failed to load Form intake')
}

/** The Requests band link's count (owner Q1-A): the same numbers as /forms. */
export function fetchAidIntakeSummary(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<FormIntakeSummaryOut> {
  return fetchAidIntake(fetchWithAuth, `${String(year)}/summary`, 'Failed to load the intake count')
}

/** Season's "CampMinder aid on no request" opened in place (owner Q4-A): one line per family × session. */
export function fetchAidAidOnNoRequest(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<AidOnNoRequestResponse> {
  return fetchAidIntake(
    fetchWithAuth,
    `${String(year)}/aid-on-no-request`,
    'Failed to load CampMinder aid on no request'
  )
}

/** Find a Camper Not Listed…: enrolled campers on no row, by name words or a CampMinder person id (25 at most). */
export function fetchAidIntakeUnlisted(
  fetchWithAuth: FetchWithAuth,
  year: number,
  q: string
): Promise<UnlistedResponse> {
  return fetchAidIntake(fetchWithAuth, `${String(year)}/unlisted`, "Couldn't search the campers", {
    q,
  })
}

/** Add a Request… (casework): the addition, its request, and with `round1_campminder` a posted Round 1 (Q5-A). */
export function addAidRequest(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: AdditionCreateIn
): Promise<AddedRequestOut> {
  return send<AddedRequestOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${String(year)}/additions`,
    body,
    "Couldn't add the request"
  )
}

/** Mark Reviewed (owner Q2-A; casework): a request the dashboard made from a registration ask is right. */
export function reviewAidAddition(
  fetchWithAuth: FetchWithAuth,
  year: number,
  additionId: string
): Promise<AddedRequestOut> {
  return send<AddedRequestOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${String(year)}/additions/${encodeURIComponent(additionId)}/review`,
    undefined,
    "Couldn't mark it reviewed"
  )
}

const intakeGapReview = (year: number) => `${BASE}/intake/${String(year)}/gaps/review`

/**
 * Mark Reviewed on a Form intake row's gaps (OD-19; casework): enrolled sessions no request holds that need none. They
 * leave Needs a look and Today's count until the camper re-enrolls or enters a new amount. A household row is
 * person 0. A session that is not one of the row's gaps now is refused (422).
 */
export function reviewAidIntakeGaps(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: IntakeGapReviewIn
): Promise<IntakeGapReviewOut> {
  return send<IntakeGapReviewOut>(
    fetchWithAuth,
    'POST',
    intakeGapReview(year),
    body,
    "Couldn't mark it reviewed"
  )
}

/** Undo Mark Reviewed on a row's gaps: the route's DELETE, the row and each session in the query. */
export function reopenAidIntakeGaps(
  fetchWithAuth: FetchWithAuth,
  year: number,
  body: IntakeGapReviewIn
): Promise<IntakeGapReviewOut> {
  const query = new URLSearchParams({
    household_cm_id: String(body.household_cm_id),
    person_cm_id: String(body.person_cm_id),
  })
  for (const sid of body.session_cm_ids) query.append('session_cm_id', String(sid))
  return send<IntakeGapReviewOut>(
    fetchWithAuth,
    'DELETE',
    `${intakeGapReview(year)}?${query.toString()}`,
    undefined,
    "Couldn't undo Mark Reviewed"
  )
}

/** Remove… (casework): the addition retired, its request withdrawn, decisions kept. A posted round refuses it. */
export function retireAidAddition(
  fetchWithAuth: FetchWithAuth,
  year: number,
  additionId: string,
  reason: string
): Promise<AddedRequestOut> {
  return send<AddedRequestOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${String(year)}/additions/${encodeURIComponent(additionId)}/retire`,
    { reason },
    "Couldn't remove the request"
  )
}

// --- Form intake: the adult aid Google Form (adult aid form design §5, §10; PR 3) ------------------------------

const formResponse = (year: number, recordId: string, action: string) =>
  `${BASE}/intake/${String(year)}/form-responses/${encodeURIComponent(recordId)}/${action}`

/** Link…'s own read: the typed answers, the respondent email and the candidates; with `q`, a search instead. */
export function fetchAidLinkCandidates(
  fetchWithAuth: FetchWithAuth,
  year: number,
  recordId: string,
  q: string
): Promise<LinkCandidatesOut> {
  return fetchAidIntake(
    fetchWithAuth,
    `${String(year)}/form-responses/${encodeURIComponent(recordId)}/candidates`,
    "Couldn't read who the response matches",
    q === '' ? {} : { q }
  )
}

/** Link… (casework): the response becomes this person's; on an ignored one it undoes the ignore. */
export function linkAidFormResponse(
  fetchWithAuth: FetchWithAuth,
  year: number,
  recordId: string,
  body: FormResponseLink
): Promise<FormResponseActionOut> {
  return send<FormResponseActionOut>(
    fetchWithAuth,
    'POST',
    formResponse(year, recordId, 'link'),
    body,
    "Couldn't link the response"
  )
}

/** Ignore… (casework): never matched again; Other needs a reason. */
export function ignoreAidFormResponse(
  fetchWithAuth: FetchWithAuth,
  year: number,
  recordId: string,
  body: FormResponseIgnore
): Promise<FormResponseActionOut> {
  return send<FormResponseActionOut>(
    fetchWithAuth,
    'POST',
    formResponse(year, recordId, 'ignore'),
    body,
    "Couldn't ignore the response"
  )
}

/** Pull Now (casework): starts a read of the form from Google (202); the read lands on its own. */
export function pullAidGoogleForm(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<{ status: string }> {
  return send<{ status: string }>(
    fetchWithAuth,
    'POST',
    `${BASE}/intake/${String(year)}/form-responses/pull`,
    undefined,
    "Couldn't start getting new forms from Google"
  )
}

/** Mark Reviewed (owner Q2, casework): a request whose form was deleted or changed after a decision stays as it is. */
export function reviewAidFormChange(
  fetchWithAuth: FetchWithAuth,
  year: number,
  requestId: string
): Promise<FormChangeReviewedOut> {
  return send<FormChangeReviewedOut>(
    fetchWithAuth,
    'POST',
    `${BASE}/requests/${String(year)}/form-changes/${encodeURIComponent(requestId)}/review`,
    undefined,
    "Couldn't mark it reviewed"
  )
}
