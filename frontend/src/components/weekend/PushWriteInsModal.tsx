/**
 * The write-in push queue's modal shell, report screen, decision deck, and
 * push/unpush execution (kindred#2477 Tasks 8/9/10). Entry is the board's
 * own "Push write-ins" toolbar button (`LodgingBoard.tsx`).
 *
 * ## The report vs. the deck vs. done
 *
 * Four stages tracked by `PushStage`, one component: `'report'` (this file,
 * the four class tiles), `'deck'` (this file wires `PushDecisionDeck.tsx` —
 * one card per building that needs a verdict), and `'done'` (what the push,
 * and then the unpush, actually did — Task 10). Kept in ONE component rather
 * than several, because the stages share the same preview fetch and the same
 * `decisions` record building up across them, and splitting that state
 * across sibling components would need to thread it back up through props
 * for no reader this modal has today.
 *
 * `decisions: Record<string, Decision>` is keyed on `PushBuildingReport.key`
 * and carries a verdict ONLY for a building the report classed `conflict` or
 * `remove` — an `add` or `match` building is shown here for audit and is
 * never queued (kindred#2477 design contract). This file declares the shape,
 * resets it on open, and filters `preview.buildings` down to the two classes
 * that need one before handing them to `PushDecisionDeck`, which is what
 * actually writes into it via `onDecide`.
 *
 * ## The report comes from `usePushPreview`, shared with the board's badge
 *
 * The fetch lives in `hooks/usePushPreview.ts` because the board's "Push
 * write-ins" badge reads the same report to count what a push would write
 * (owner ruling 2026-08-28). One cache slot, two observers: what the badge
 * summarises is what this modal renders. That hook's doc carries why it opts
 * down to `staleTime: 0` — in short, this modal stays mounted across opens,
 * so `refetchOnMount: 'always'` alone can never make a reopen re-ask.
 *
 * ## 409 stale is not an error
 *
 * `executeWriteInPush`'s 409 `{reason: 'stale', report}` means the board or
 * the scenario moved between the preview fetch and the push click — a normal
 * thing to hit, not a fault. The fresh report replaces the cached preview
 * (`queryClient.setQueryData`, keeping this component and `useQuery` as the
 * single source of the rendered report rather than a second copy in local
 * state), decisions are dropped since they were made against buildings that
 * may no longer exist in the same shape, and the modal returns to `'report'`
 * with a one-line explanation. No toast — a toast reads as "something broke".
 *
 * ## Unpush lives only on the success screen (v1, ruled)
 *
 * There is no Unpush entry point anywhere else in this modal or on the
 * board. `pushResult.push_id` is the only handle Unpush needs, and it only
 * exists once a push has actually run in this session.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import toast from '../../kit/toast'

import { useApiWithAuth } from '../../hooks/useApiWithAuth'
import { usePushPreview } from '../../hooks/usePushPreview'
import {
  executeWriteInPush,
  LodgingApiError,
  unpushWriteIns,
  type PushBuildingReport,
  type PushPreview,
  type PushResult,
} from '../../services/lodgingApi'
import { invalidateLodgingRegistryQueries, queryKeys } from '../../utils/queryKeys'
import { QueryGuard } from '../../kit/QueryGuard'
import { Modal } from '../../kit/Modal'
import { StateLine } from '../../kit/States'
import { StatTile } from '../../kit/Tiles'
import { NoSizeMark } from './NoSizeMark'
import { PushDecisionDeck } from './PushDecisionDeck'
import { decisionsNeeded, pushableRows, writtenRows } from './pushCounts'
import { VERDICT_TONE } from './verdictTone'
import { BUTTON_LOOK } from '../../kit/buttonLooks'

/** Which screen the modal is showing. */
export type PushStage = 'report' | 'deck' | 'done'

/**
 * One verdict per building the report classed `conflict` or `remove` — the
 * only two classes a push cannot apply without staff choosing a side.
 * `'live'`/`'scenario'` resolve a CONFLICT (keep the live occupant or take
 * the scenario's); `'keep'`/`'remove'` resolve a building the scenario no
 * longer writes into at all.
 */
export type Decision = 'live' | 'scenario' | 'keep' | 'remove'

/**
 * Every `conflict`/`remove` building defaults to its ACTIONABLE side — owner
 * ruling 2026-08-24 (visual round 2, item 6): decisions arrive pre-populated
 * the instant the preview loads, never blank. `conflict` defaults to
 * `'scenario'` (take what this scenario proposes) and `remove` defaults to
 * `'remove'` (the scenario carries nothing here, so the push removes it) —
 * both are the change a push actually makes if staff never touch the deck at
 * all, which is what "actionable" means here. Staff review-and-override from
 * this pre-picked state rather than building it up from nothing.
 */
function defaultDecisionsFor(buildings: readonly PushBuildingReport[]): Record<string, Decision> {
  const decisions: Record<string, Decision> = {}
  for (const building of buildings) {
    if (building.cls === 'conflict') decisions[building.key] = 'scenario'
    else if (building.cls === 'remove') decisions[building.key] = 'remove'
  }
  return decisions
}

/** Who a push created and who it deleted, named. */
interface PushedNames {
  added: string[]
  removed: string[]
}

/**
 * The occupants a push is about to create and delete, read off the report it
 * is being made against (owner ruling 2026-08-24, visual round 2, item 5:
 * the success screen names WHO, not just how many).
 *
 * Computed at PUSH time and carried through the mutation, because the push
 * invalidates its own preview on success — see `pushedNames` state.
 *
 * `add` buildings always write their draft rows unconditionally; `remove`
 * buildings only write a removal when staff decided 'remove' (their
 * actionable default, but staff may have flipped it to 'keep').
 * `conflict`-class replacements are deliberately NOT named — the ruling
 * scopes naming to unconditional creates and deletes, not to a resolved
 * conflict, which the deck has already shown both sides of.
 */
function pushedNamesFor(preview: PushPreview, decisions: Record<string, Decision>): PushedNames {
  return {
    added: preview.buildings
      .filter((b) => b.cls === 'add')
      .flatMap((b) => b.draft.map((row) => row.occupant_name)),
    removed: preview.buildings
      .filter((b) => b.cls === 'remove' && decisions[b.key] === 'remove')
      .flatMap((b) => b.live.map((row) => row.occupant_name)),
  }
}

export interface PushWriteInsModalProps {
  year: number
  sessionCmId: number
  scenario: string
  isOpen: boolean
  onClose: () => void
  /** The weekend's `session_type`, for the deck's adult-only Jotform marks. */
  sessionType?: string | undefined
}

const CLASS_ORDER: ReadonlyArray<PushBuildingReport['cls']> = ['add', 'match', 'conflict', 'remove']

/**
 * Label per class. The accent comes from `verdictTone.ts` — shared with the
 * scenario-vs-CampMinder compare (kindred#2478 §5), which renders the same
 * four verdicts one grain over and must not drift onto a second palette for
 * them. `'remove'` reads "Not in scenario"
 * rather than "Will remove": the scenario never asked to remove anything —
 * it simply carries no draft row for a building the live board still holds
 * one for, and pushing is what would turn that absence into a removal.
 */
const TILE_META: Record<PushBuildingReport['cls'], { label: string; className: string }> = {
  add: { label: 'Will add', className: VERDICT_TONE.add },
  match: { label: 'Already matches', className: VERDICT_TONE.match },
  conflict: { label: 'Conflicts', className: VERDICT_TONE.conflict },
  remove: { label: 'Not in scenario', className: VERDICT_TONE.remove },
}

/**
 * `add`/`remove` tiles name the occupant the push will create or delete,
 * not just the building — owner ruling 2026-08-24 (visual round 2, item 5):
 * staff approving an add or a removal need to see WHO, not just WHERE. A
 * building can carry more than one row (kindred#2477's fixture: two
 * write-ins added to one building), so this is per-ROW, not per-building,
 * and so is the tile's count (kindred#2806) — it agrees with the Push button.
 * The list wraps instead of taking the tile's one-line cut: a "no size" mark
 * past the cut would warn nobody.
 */
function WriteInSummary({
  cls,
  buildings,
}: {
  cls: 'add' | 'remove'
  buildings: readonly PushBuildingReport[]
}) {
  const entries = buildings.flatMap((building) =>
    writtenRows(building).map((row) => ({ row, label: building.label }))
  )
  return (
    <span data-testid={`push-summary-${cls}`} className="whitespace-normal">
      {entries.map(({ row, label }, index) => (
        <span key={`${row.unit_id}-${String(index)}`}>
          {`${row.occupant_name} — ${label}`}
          {row.party_size === null && ' '}
          <NoSizeMark row={row} />
          {index < entries.length - 1 && ', '}
        </span>
      ))}
    </span>
  )
}

/** "4 write-ins in 3 cabins", the number at the tile's own size and the words under it in weight. */
function WriteInCount({ buildings }: { buildings: readonly PushBuildingReport[] }) {
  const rows = buildings.reduce((total, b) => total + writtenRows(b).length, 0)
  const cabins = buildings.length
  return (
    <>
      {rows}
      <span className="text-xs font-medium">
        {` write-in${rows === 1 ? '' : 's'} in ${String(cabins)} cabin${cabins === 1 ? '' : 's'}`}
      </span>
    </>
  )
}

function ReportTile({
  cls,
  buildings,
}: {
  cls: PushBuildingReport['cls']
  buildings: readonly PushBuildingReport[]
}) {
  const meta = TILE_META[cls]
  const empty = buildings.length === 0
  // `match`/`conflict` are audit-only here and stay per cabin, count and list
  // both: a deck card settles a whole building, and names its occupants.
  const byWriteIn = cls === 'add' || cls === 'remove'
  return (
    <StatTile
      variant="caps-row"
      toneClass={meta.className}
      label={meta.label}
      value={byWriteIn && !empty ? <WriteInCount buildings={buildings} /> : buildings.length}
      summary={
        empty ? undefined : byWriteIn ? (
          <WriteInSummary cls={cls} buildings={buildings} />
        ) : (
          buildings.map((b) => b.label).join(', ')
        )
      }
    />
  )
}

function ReportScreen({
  preview,
  onReview,
  onPush,
  isPushing,
}: {
  preview: PushPreview
  onReview: () => void
  onPush: () => void
  isPushing: boolean
}) {
  if (preview.buildings.length === 0) {
    return (
      <StateLine tone="mutedSm">
        This scenario&rsquo;s write-ins already match CampMinder. Nothing to push.
      </StateLine>
    )
  }

  const byClass: Record<PushBuildingReport['cls'], PushBuildingReport[]> = {
    add: [],
    match: [],
    conflict: [],
    remove: [],
  }
  for (const building of preview.buildings) byClass[building.cls].push(building)

  // Both from `pushCounts.ts`, which the board's badge counts with too — one
  // definition of what needs deciding and what a decision-free push writes,
  // rather than the same arithmetic spelled out on either side of the modal
  // boundary. `decisionsNeeded` is buildings (a deck card settles a whole
  // building); `pushableRows` is add-class draft rows only, because
  // `execute_push`'s `match` branch writes nothing at all.
  const decisionCount = decisionsNeeded(preview.buildings)
  const pushCount = pushableRows(preview.buildings)

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {CLASS_ORDER.map((cls) => (
          <ReportTile key={cls} cls={cls} buildings={byClass[cls]} />
        ))}
      </div>
      <div className="flex justify-end">
        {decisionCount > 0 ? (
          <button type="button" className={BUTTON_LOOK.lodgePrimary} onClick={onReview}>
            {`Review ${String(decisionCount)} decision${decisionCount === 1 ? '' : 's'} →`}
          </button>
        ) : (
          <button
            type="button"
            className={BUTTON_LOOK.lodgePrimaryDim}
            disabled={isPushing}
            onClick={onPush}
          >
            {isPushing
              ? 'Pushing…'
              : `Push ${String(pushCount)} write-in${pushCount === 1 ? '' : 's'}`}
          </button>
        )}
      </div>
    </div>
  )
}

type ResultField = 'added' | 'removed' | 'replaced' | 'kept' | 'matched'

/** Reuses the report tiles' semantic colors — added~add, removed~remove,
 * replaced~conflict (a replace IS a resolved conflict), kept/matched share
 * the report's neutral "nothing to decide" look. */
const RESULT_TILE_META: Record<ResultField, { label: string; className: string }> = {
  added: { label: 'Added', className: TILE_META.add.className },
  removed: { label: 'Removed', className: TILE_META.remove.className },
  replaced: { label: 'Replaced', className: TILE_META.conflict.className },
  kept: { label: 'Kept', className: TILE_META.match.className },
  matched: { label: 'Matched', className: TILE_META.match.className },
}

const RESULT_FIELDS: readonly ResultField[] = ['added', 'removed', 'replaced', 'kept', 'matched']

function ResultTile({ field, value }: { field: ResultField; value: number }) {
  const meta = RESULT_TILE_META[field]
  return <StatTile variant="caps" toneClass={meta.className} label={meta.label} value={value} />
}

/** One label + names group under the result tiles — owner ruling 2026-08-24
 * (visual round 2, item 5): staff see WHO was added and WHO was removed,
 * not just the counts. One line per person, no group when there's nobody
 * to name. */
function NameList({ label, names }: { label: string; names: readonly string[] }) {
  if (names.length === 0) return null
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-muted-foreground text-xs font-bold tracking-wider uppercase opacity-80">
        {label}
      </span>
      {names.map((name, i) => (
        <p key={`${name}-${String(i)}`} className="text-sm">
          {name}
        </p>
      ))}
    </div>
  )
}

function PushSuccessScreen({
  result,
  addedNames,
  removedNames,
  onUnpush,
  isUnpushing,
  driftBuildings,
}: {
  result: PushResult
  addedNames: readonly string[]
  removedNames: readonly string[]
  onUnpush: () => void
  isUnpushing: boolean
  driftBuildings: readonly string[] | null
}) {
  if (result.no_op) {
    return <StateLine tone="mutedSm">Nothing to push — every write-in already matches.</StateLine>
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {RESULT_FIELDS.map((field) => (
          <ResultTile key={field} field={field} value={result[field]} />
        ))}
      </div>
      {(addedNames.length > 0 || removedNames.length > 0) && (
        <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
          {/* "Occupants added/removed", not the bare "Added"/"Removed" the
              tiles above already use — a duplicate label would make every
              `getByText('Added')` query in this screen ambiguous. */}
          <NameList label="Occupants added" names={addedNames} />
          <NameList label="Occupants removed" names={removedNames} />
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        One event: the push records its adds and removes together, so Unpush deletes what it added
        and restores what it removed.
      </p>
      {driftBuildings !== null && (
        <p className="text-sm text-red-700 dark:text-red-300">
          {`These changed since the push — resolve on the board: ${driftBuildings.join(', ')}`}
        </p>
      )}
      <div className="flex justify-end">
        <button
          type="button"
          className={BUTTON_LOOK.lodgeSecondaryDim}
          disabled={isUnpushing}
          onClick={onUnpush}
        >
          {isUnpushing ? 'Unpushing…' : 'Unpush'}
        </button>
      </div>
    </div>
  )
}

function UnpushSuccessScreen({
  result,
  onBackToReport,
}: {
  result: { restored: number; deleted: number }
  onBackToReport: () => void
}) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">
        {`Unpushed — restored ${String(result.restored)}, deleted ${String(result.deleted)}.`}
      </p>
      <div className="flex justify-end">
        <button type="button" className={BUTTON_LOOK.lodgeSecondary} onClick={onBackToReport}>
          Back to report
        </button>
      </div>
    </div>
  )
}

export function PushWriteInsModal({
  year,
  sessionCmId,
  scenario,
  isOpen,
  onClose,
  sessionType,
}: PushWriteInsModalProps) {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  const previewKey = queryKeys.pushPreview(year, sessionCmId, scenario)

  const [stage, setStage] = useState<PushStage>('report')
  const [decisions, setDecisions] = useState<Record<string, Decision>>({})
  const [pushResult, setPushResult] = useState<PushResult | null>(null)
  // Who the push created and who it deleted, SNAPSHOT at push time rather
  // than re-derived from `query.data` on the success screen. The push's own
  // `invalidateLodgingRegistryQueries` now reaches the push-preview key —
  // that is what drops the board's badge to 0 the moment a push lands — so
  // by the time this screen renders, the cached report has been replaced by
  // one in which everything matches and there is nobody left to name.
  const [pushedNames, setPushedNames] = useState<PushedNames | null>(null)
  const [unpushResult, setUnpushResult] = useState<{ restored: number; deleted: number } | null>(
    null
  )
  const [driftBuildings, setDriftBuildings] = useState<readonly string[] | null>(null)
  // Set only by the 409-stale recovery path below; cleared on every open and
  // every push attempt, so it never survives to describe a LATER report.
  const [staleNotice, setStaleNotice] = useState(false)

  // Render-time reset, the same idiom `LodgingBoard`'s own `lastSessionCmId`
  // uses: the modal stays mounted across opens (`ui/Modal`'s exit fade needs
  // that), so without this a staff member who reached the deck reviewing one
  // scenario would reopen the modal on a DIFFERENT scenario still sitting in
  // stage 'deck' with the previous scenario's decisions attached.
  //
  // `decisions` re-derives from whatever preview is CURRENTLY cached for this
  // key (owner ruling 2026-08-24, visual round 2, item 6: reset-on-reopen
  // must re-derive the actionable defaults, never blank to `{}`) rather than
  // waiting for the fresh fetch below to land — the `useEffect` right after
  // this block re-derives again once that fetch actually resolves, which is
  // what corrects this if the cached preview turns out to be stale.
  const [wasOpen, setWasOpen] = useState(isOpen)
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen)
    if (isOpen) {
      setStage('report')
      setDecisions(
        defaultDecisionsFor(queryClient.getQueryData<PushPreview>(previewKey)?.buildings ?? [])
      )
      setPushResult(null)
      setPushedNames(null)
      setUnpushResult(null)
      setDriftBuildings(null)
      setStaleNotice(false)
    }
  }

  const query = usePushPreview({ year, sessionCmId, scenario, enabled: isOpen })

  // The other half of "re-derive from the fresh preview": whenever a NEW
  // preview object lands for this key — the first successful fetch, a
  // reopen's refetch resolving with different content, or the 409-stale
  // handler below swapping in a fresh report — repopulate `decisions` to the
  // actionable defaults for THAT preview. React Query's structural sharing
  // keeps `query.data` referentially stable when a refetch returns content
  // identical to what's already cached, so this does not re-fire (and does
  // not fight a staff override) on every render, only on an actual change.
  useEffect(() => {
    if (query.data === undefined) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing decisions with a fetched preview object we don't own the identity of; re-derives only when React Query hands us a genuinely different `query.data` reference (see comment above)
    setDecisions(defaultDecisionsFor(query.data.buildings))
  }, [query.data])

  const pushMutation = useMutation<
    PushResult,
    Error,
    { digest: string; decisions: Record<string, Decision>; names: PushedNames }
  >({
    mutationFn: (vars) =>
      executeWriteInPush(fetchWithAuth, {
        year,
        sessionCmId,
        scenario,
        digest: vars.digest,
        decisions: vars.decisions,
      }),
    onSuccess: (result, vars) => {
      setPushResult(result)
      setPushedNames(vars.names)
      setUnpushResult(null)
      setDriftBuildings(null)
      setStage('done')
      invalidateLodgingRegistryQueries(queryClient)
    },
    onError: (error) => {
      // See the module doc's "409 stale is not an error" section.
      if (
        error instanceof LodgingApiError &&
        error.detail !== undefined &&
        error.detail.reason === 'stale'
      ) {
        queryClient.setQueryData(previewKey, error.detail.report)
        // Set directly from the fresh report rather than waiting on the
        // `useEffect` above to catch `query.data`'s change — same result,
        // no gap where the (about-to-be-replaced) report screen would need
        // to render blank decisions first.
        setDecisions(defaultDecisionsFor(error.detail.report.buildings))
        setStage('report')
        setStaleNotice(true)
        return
      }
      toast.error(error.message)
    },
  })

  const unpushMutation = useMutation<
    { push_id: string; restored: number; deleted: number },
    Error,
    string
  >({
    mutationFn: (pushId) => unpushWriteIns(fetchWithAuth, { pushId, year, sessionCmId }),
    onSuccess: (result) => {
      setUnpushResult({ restored: result.restored, deleted: result.deleted })
      setDriftBuildings(null)
      invalidateLodgingRegistryQueries(queryClient)
    },
    onError: (error) => {
      if (
        error instanceof LodgingApiError &&
        error.detail !== undefined &&
        error.detail.reason === 'drift'
      ) {
        setDriftBuildings(error.detail.buildings)
        return
      }
      toast.error(error.message)
    },
  })

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Push write-ins"
      // Dropped one step (owner ruling 2026-08-24, visual round 2, item 1):
      // "2xl" (max-w-6xl) read too wide for a screen whose content is four
      // small tiles or a single deck card. "xl" (max-w-4xl) still fits the
      // report tiles (they wrap 2x2 at this width, which is fine) and the
      // deck card comfortably.
      size="xl"
      // spec §7: the three stages (report, deck, done) change content
      // height — exactly the defect `anchor="top"` exists for (`ui/Modal`'s
      // own doc). Centred, a height change re-centres the whole card and
      // everything above the changed region moves with it.
      anchor="top"
    >
      <QueryGuard<PushPreview>
        isLoading={query.isPending}
        error={query.error}
        data={query.data}
        label="push preview"
        emptyMessage="This scenario's write-ins already match CampMinder. Nothing to push."
      >
        {(preview) => {
          const handlePush = () => {
            setStaleNotice(false)
            pushMutation.mutate({
              digest: preview.digest,
              decisions,
              names: pushedNamesFor(preview, decisions),
            })
          }

          if (stage === 'report') {
            return (
              <div className="flex flex-col gap-3">
                {staleNotice && (
                  <p className="rounded-xl border-2 border-amber-200 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
                    The board changed while you were reviewing — here&rsquo;s the fresh comparison.
                  </p>
                )}
                <ReportScreen
                  preview={preview}
                  onReview={() => {
                    setStage('deck')
                  }}
                  onPush={handlePush}
                  isPushing={pushMutation.isPending}
                />
              </div>
            )
          }
          if (stage === 'deck') {
            // Only conflict/remove buildings ever need a verdict — add/match
            // are shown on the report screen for audit and are never queued
            // (module doc's "the digest, not a staleTime" section covers the
            // rest of the report/deck split).
            const deckBuildings = preview.buildings.filter(
              (b) => b.cls === 'conflict' || b.cls === 'remove'
            )
            const decidedCount = deckBuildings.filter((b) => decisions[b.key] !== undefined).length
            return (
              <PushDecisionDeck
                buildings={deckBuildings}
                decisions={decisions}
                onDecide={(key, decision) => {
                  setDecisions((prev) => ({ ...prev, [key]: decision }))
                }}
                onPush={handlePush}
                pushDisabled={deckBuildings.length > decidedCount || pushMutation.isPending}
                sessionType={sessionType}
              />
            )
          }

          // stage === 'done'
          if (unpushResult !== null) {
            return (
              <UnpushSuccessScreen
                result={unpushResult}
                onBackToReport={() => {
                  setPushResult(null)
                  setUnpushResult(null)
                  setDriftBuildings(null)
                  setStage('report')
                  void query.refetch()
                }}
              />
            )
          }
          if (pushResult === null) return null
          return (
            <PushSuccessScreen
              result={pushResult}
              addedNames={pushedNames?.added ?? []}
              removedNames={pushedNames?.removed ?? []}
              driftBuildings={driftBuildings}
              isUnpushing={unpushMutation.isPending}
              onUnpush={() => {
                if (pushResult.push_id === '') return
                unpushMutation.mutate(pushResult.push_id)
              }}
            />
          )
        }}
      </QueryGuard>
    </Modal>
  )
}

export default PushWriteInsModal
