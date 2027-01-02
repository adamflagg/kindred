import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle, GitMerge, Plus, Undo2, Users, X, XCircle } from 'lucide-react'

import { useRequestPlace, type ListName } from '../hooks/requests/useRequestPlace'
import { canApprove, useRequestSteps, type Updates } from '../hooks/requests/useRequestSteps'
import { useSplitSources } from '../hooks/requests/useRequestSources'
import { useSessionRequests } from '../hooks/requests/useSessionRequests'
import { useRetainedDialog } from '../hooks/useRetainedDialog'
import { Card } from '../kit/CardSurface'
import { askConfirm } from '../kit/confirm'
import { Picker, PickerMulti } from '../kit/Picker'
import { Busy, FailedLine, LoadError } from '../kit/QueryGuard'
import { Segmented } from '../kit/Segmented'
import { QueueDone } from '../kit/SideQueue'
import { EmptyPanel, LoadingBlock } from '../kit/States'
import { toast } from '../kit/toast'
import { KIT_BTN, KIT_BTN2, KIT_BTN_DANGER } from '../kit/tokens'
import { ToolbarRow, ToolbarText } from '../kit/ToolbarParts'
import { ToolbarSearch } from '../kit/ToolbarSearch'
import type { PersonsResponse } from '../types/pocketbase-types'
import { unreadWords } from '../utils/failedReads'
import { formatSourceField } from '../utils/formatSourceField'
import { REQUEST_TYPE_OPTIONS } from '../utils/requestTypeLabel'
import CamperDetailsPanel from './CamperDetailsPanel'
import CreateRequestModal from './CreateRequestModal'
import MergeRequestsModal, { type MergeOffer } from './MergeRequestsModal'
import { RepeatedRequestDialog } from './RepeatedRequestDialog'
import { CamperRail } from './requests/CamperRail'
import {
  isKnown,
  ask,
  byGrade,
  isFirst,
  isFound,
  isSearch,
  KINDS,
  kindOf,
  sourcesOf,
  STATUS_LABEL,
  target,
  type Req,
} from './requests/model'
import { CamperWords, Question } from './requests/Question'
import { RequestList, type Item, type Part, type Sort } from './requests/RequestList'
import { keyIsTaken } from './requests/useKeys'
import SplitRequestModal from './SplitRequestModal'

interface RequestReviewPanelProps {
  sessionId: number
  /** The all-gender sessions whose requests stand in this list too. */
  relatedSessionIds?: number[]
  year: number
  sessionName?: string | undefined
  /** The campers the board already holds, so rows have names on the first paint (kindred#1310). */
  seedPersons?: PersonsResponse[]
}

const SOURCES = [
  'bunk_request_form',
  'socialize_with',
  'manual',
  'staff_not_bunk_with',
  'bunking_notes',
  'internal_notes',
]
const STATUSES = ['pending', 'resolved', 'declined']
const BY_CAMPER: Sort = { by: 'camper', up: true }
const NO_SESSIONS: number[] = []
/** What stands above and below the list's card, so its rows scroll inside it and the page does not. */
const HEIGHT = 'max(480px, calc(100vh - 404px))'

/** A session's requests: the list on the left, the open one's question in the middle, its camper on the right. */
export default function RequestReviewPanel({
  sessionId,
  relatedSessionIds = NO_SESSIONS,
  year,
  sessionName = 'this session',
  seedPersons,
}: RequestReviewPanelProps) {
  // By season too: CampMinder uses a session's number again every season.
  const scope = `kindred-requests-${String(sessionId)}-${String(year)}`
  const { place, filters, go, narrow } = useRequestPlace(scope)
  const { list, find } = place
  const {
    book,
    list: read,
    campers,
    names,
    namesFailed,
    placed,
    placesFailed,
  } = useSessionRequests({
    sessionId,
    relatedSessionIds,
    year,
    sessionName,
    seedPersons,
  })

  /** Answered since this list was opened: they stay in it, dimmed. */
  const [done, setDone] = useState<ReadonlySet<string>>(new Set())
  const [folded, setFolded] = useState<ReadonlySet<Part>>(new Set())
  const [sort, setSort] = useState(BY_CAMPER)
  /** The ticked rows; undefined while staff are not selecting. */
  const [ticked, setTicked] = useState<ReadonlySet<string> | undefined>()
  const [panelFor, setPanelFor] = useState<number | null>(null)
  const createDialog = useRetainedDialog<{ cmId?: number }>()
  const mergeDialog = useRetainedDialog<{ requests: Req[]; offer?: MergeOffer | undefined }>()
  const splitDialog = useRetainedDialog<Req>()
  const splitSources = useSplitSources(splitDialog.data)

  // The tab stays mounted while the session or season under it changes: what belongs to the last one goes.
  const [shownScope, setShownScope] = useState(scope)
  if (scope !== shownScope) {
    setShownScope(scope)
    setDone(new Set())
    setFolded(new Set())
    setSort(BY_CAMPER)
    setTicked(undefined)
  }
  const scopeNow = useRef(scope)
  useEffect(() => {
    scopeNow.current = scope
  })

  const searching = isSearch(find)
  const queue = list === 'pending' && !searching
  const { requests } = book
  const waiting = useMemo(() => requests.filter((r) => r.status === 'pending'), [requests])
  const asks = useMemo(() => new Map(waiting.map((r) => [r.id, ask(r, book)])), [waiting, book])

  const openList = (to: ListName) => {
    go({ list: to, find: '', open: '' })
    setDone(new Set())
    setTicked(undefined)
  }

  // ── The rows ──
  const items = useMemo<Item[]>(() => {
    const line = (r: Req): Item => ({ id: r.id, who: r.requester_id, r })
    if (searching) {
      // The camper who is looked for first, with everything they asked for; then who asked for them.
      const whole = [...(book.here?.values() ?? [])].filter((p) => isFound(find, p))
      const hit = new Set(whole.map((p) => p.cm_id))
      const found = requests
        .filter(
          (r) =>
            isFound(find, book.people.get(r.requester_id), book.people.get(r.requestee_id)) ||
            (!isKnown(r) &&
              r.requested_person_name.toLowerCase().includes(find.trim().toLowerCase()))
        )
        .toSorted(
          (a, b) =>
            Number(hit.has(b.requester_id)) - Number(hit.has(a.requester_id)) || byGrade(a, b, book)
        )
      const without = whole.filter((p) => !requests.some((r) => r.requester_id === p.cm_id))
      return [
        ...without.map((p) => ({ id: `c${String(p.cm_id)}`, who: p.cm_id })),
        ...found.map(line),
      ]
    }
    const any = (picked: readonly string[], has: readonly string[]) =>
      picked.length === 0 || has.some((v) => picked.includes(v))
    const shown =
      list === 'pending'
        ? requests.filter(
            (r) =>
              done.has(r.id) ||
              (r.status === 'pending' && (!filters.kind || kindOf(r) === filters.kind))
          )
        : requests.filter(
            (r) =>
              any(filters.statuses, [r.status]) &&
              any(filters.types, [r.request_type]) &&
              any(filters.sources, sourcesOf(r))
          )
    const way = sort.up ? 1 : -1
    const sorted = shown.toSorted((a, b) =>
      sort.by === 'camper'
        ? way * byGrade(a, b, book)
        : way * target(a, book).localeCompare(target(b, book)) || byGrade(a, b, book)
    )
    if (list !== 'pending') return sorted.map(line)
    const first = sorted.filter((r) => isFirst(r, book))
    return [...first, ...sorted.filter((r) => !isFirst(r, book))].map(line)
  }, [requests, book, searching, find, list, filters, done, sort])

  const isOpenQuestion = useCallback((i: Item) => !queue || i.r?.status === 'pending', [queue])
  const partCounts = useMemo(() => {
    const open = queue ? items.filter(isOpenQuestion) : []
    const first = open.filter((i) => i.r && isFirst(i.r, book)).length
    return { first, notes: open.length - first }
  }, [items, queue, book, isOpenQuestion])
  const inParts =
    queue &&
    items.some((i) => i.r && isFirst(i.r, book)) &&
    items.some((i) => i.r && !isFirst(i.r, book))
  const partOf = (i: Item): Part | undefined =>
    inParts && i.r ? (isFirst(i.r, book) ? 'first' : 'notes') : undefined
  const inSight = items.filter((i) => !folded.has(partOf(i) ?? 'first') || !inParts)

  // ── The open row ──
  const byRequest = useMemo(() => new Map(requests.map((r) => [r.id, r])), [requests])
  const now = ((): Item | undefined => {
    const listed = items.find((i) => i.id === place.open)
    if (listed) return listed
    const r = byRequest.get(place.open)
    if (r) return { id: r.id, who: r.requester_id, r }
    const camper = /^c(\d+)$/.exec(place.open)
    if (camper) return { id: place.open, who: Number(camper[1]) }
    return inSight.find(isOpenQuestion)
  })()

  const open = useCallback((id: string) => go({ open: id }), [go])
  // The one on screen stays when another request comes in before it: staff may be about to press its key.
  const settled = !read.isLoading && !names.isLoading
  const shown = now?.id
  useEffect(() => {
    if (settled && shown !== undefined && shown !== place.open) open(shown)
  }, [settled, shown, place.open, open])
  const narrowTo = (to: Parameters<typeof narrow>[0]) => {
    narrow(to)
    open('')
  }
  /** On Pending an answer leads to the next question; everywhere else the row stays open. */
  const onStart = (id: string, updates: Updates) => {
    if (!queue || updates.status === 'pending') {
      open(id)
      return
    }
    const at = inSight.findIndex((i) => i.id === id)
    const rest = [...inSight.slice(at + 1), ...inSight.slice(0, Math.max(at, 0))]
    open(rest.find((i) => isOpenQuestion(i) && i.id !== id)?.id ?? '')
  }
  const onDone = (ids: readonly string[], savedIn: string) => {
    if (savedIn !== scopeNow.current) return // staff have opened another session since
    setDone((was) => new Set([...was, ...ids]))
    setTicked((was) => was && new Set([...was].filter((id) => !ids.includes(id))))
  }
  const onUndone = useCallback((ids: readonly string[]) => {
    setDone((was) => new Set([...was].filter((id) => !ids.includes(id))))
  }, [])
  const steps = useRequestSteps({ book, scope, onStart, onDone, onUndone })
  const { held, cancel: dropHeld, proceed } = steps.repeat

  // ── The arrow keys ──
  const walk = useRef({ ids: [] as string[], at: '' })
  useEffect(() => {
    walk.current = { ids: inSight.map((i) => i.id), at: now?.id ?? '' }
  })
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || keyIsTaken(e)) return
      e.preventDefault()
      const { ids, at } = walk.current
      const next = ids[ids.indexOf(at) + (e.key === 'ArrowDown' ? 1 : -1)]
      if (next) open(next)
    }
    document.addEventListener('keydown', press)
    return () => document.removeEventListener('keydown', press)
  }, [open])

  // ── Several at once ──
  const picked = items.flatMap((i) => (i.r && ticked?.has(i.id) ? [i.r] : []))
  const canMerge =
    picked.length > 1 &&
    picked.every(
      (r) => r.requester_id === picked[0]?.requester_id && r.session_id === picked[0].session_id
    )
  const tick = (id: string) =>
    setTicked((was) => {
      const next = new Set(was)
      if (!next.delete(id)) next.add(id)
      return next
    })
  // Never one that is folded away, nor on Pending one that was just answered: Decline would turn that answer round.
  const tickable = inSight.filter((i) => i.r && isOpenQuestion(i)).map((i) => i.id)
  const tickAll = () => setTicked(new Set(tickable.every((id) => ticked?.has(id)) ? [] : tickable))
  const bulk = async (action: 'approve' | 'decline') => {
    const rows = action === 'approve' ? picked.filter(canApprove) : picked
    const left = picked.length - rows.length
    const n = (k: number) => `${String(k)} ${k === 1 ? 'request' : 'requests'}`
    const stays = `${n(left)} ${left === 1 ? 'names' : 'name'} nobody yet, or neither older nor younger kids. Open ${left === 1 ? 'it' : 'each'} to answer it.`
    if (rows.length === 0) {
      toast.error(`Nothing approved: ${stays}`)
      return
    }
    const verb = action === 'approve' ? 'Approve' : 'Decline'
    const yes = await askConfirm({
      title: `${verb} ${n(rows.length)}?`,
      message:
        left > 0
          ? `Left as ${left === 1 ? 'it is' : 'they are'}: ${stays}`
          : 'Undo puts them back to how they are now.',
      confirmLabel: verb,
      danger: action === 'decline',
    })
    if (yes) steps.bulk(rows, action)
  }
  /** The pair in the list's order: the first one's camper is what the window offers to keep. */
  const openMerge = (pair: readonly Req[], offer?: MergeOffer) => {
    const at = (r: Req) => {
      const i = items.findIndex((x) => x.id === r.id)
      return i < 0 ? items.length : i
    }
    mergeDialog.open({ requests: pair.toSorted((a, b) => at(a) - at(b)), offer })
  }
  const mergeHeld = () => {
    if (!held) return
    // The edit was never saved, so the window is told what it asked for: the camper just picked is on the other
    // request; a type just picked goes on the edited one. The merge keeps that one's status, so a declined one gives
    // way to the other: a live request must not end up hidden behind it.
    const { request, updates, existing } = held
    const keepEdited = updates.requestee_id === undefined && request.status !== 'declined'
    openMerge([request, existing], {
      targetId: keepEdited ? request.id : existing.id,
      type: updates.request_type ?? request.request_type,
      approve: updates.status === 'resolved', // what picking a camper would have saved
    })
    dropHeld()
  }

  const ready = !read.isLoading && !read.isLoadingError
  const count = (is: (r: Req) => boolean) => requests.filter(is).length
  const nothingWaits = (
    <div className="mx-auto mt-10 max-w-sm">
      <QueueDone>Nothing is pending in {sessionName}.</QueueDone>
    </div>
  )

  const centre = () => {
    if (!now) {
      return queue && !filters.kind ? (
        nothingWaits
      ) : (
        <EmptyPanel frame={false} title="Nothing to show" />
      )
    }
    if (!now.r) return <CamperWords key={now.id} cmId={now.who} book={book} />
    const r = now.r
    return (
      <Question
        key={r.id}
        r={r}
        asked={asks.get(r.id) ?? ask(r, book)}
        book={book}
        queue={queue}
        campersFailed={
          campers.isLoadingError ? (
            <FailedLine className="" onRetry={() => void campers.refetch()}>
              Couldn&apos;t load the campers, so nobody can be offered.
            </FailedLine>
          ) : null
        }
        onChange={(updates) => void steps.change(r, updates)}
        onOpen={open}
        onSplit={() => splitDialog.open(r)}
      />
    )
  }

  const body = () => {
    if (read.isLoading) {
      return (
        <div className="border-border border-t py-16">
          <LoadingBlock>Loading requests...</LoadingBlock>
        </div>
      )
    }
    if (read.isLoadingError) {
      return (
        <LoadError
          label="request"
          error={read.error}
          onRetry={() => void read.refetch()}
          frame={false}
        />
      )
    }
    return (
      <div className="flex" style={{ height: HEIGHT }}>
        <div className="border-border flex w-[468px] flex-none flex-col border-r">
          <RequestList
            key={`${scope}-${list}-${String(searching)}`}
            items={items}
            at={now?.id}
            book={book}
            asks={asks}
            done={queue ? done : new Set()}
            queue={queue}
            partOf={partOf}
            partCounts={partCounts}
            folded={folded}
            onFold={(part) =>
              setFolded((was) => {
                const next = new Set(was)
                if (!next.delete(part)) next.add(part)
                return next
              })
            }
            sort={searching ? BY_CAMPER : sort}
            onSort={(by) => setSort((was) => ({ by, up: was.by === by ? !was.up : true }))}
            ticked={searching ? undefined : ticked}
            tickable={tickable}
            onTick={tick}
            onTickAll={tickAll}
            onOpen={open}
            empty={
              searching
                ? `Nobody in ${sessionName} fits “${find.trim()}”`
                : queue && !filters.kind
                  ? 'Nothing is pending'
                  : 'No requests match these filters'
            }
          />
        </div>
        <div
          className="min-w-0 flex-1 [scrollbar-width:thin] overflow-y-auto px-5 py-4"
          data-testid="request-question"
        >
          {centre()}
        </div>
        {now && (
          <div className="border-border bg-muted/20 w-[276px] flex-none [scrollbar-width:thin] overflow-y-auto border-l">
            <CamperRail
              cmId={now.who}
              at={now.r?.id}
              book={book}
              year={year}
              onRequest={open}
              onCamper={(cmId) => open(`c${String(cmId)}`)}
              onPanel={() => setPanelFor(now.who)}
              onAdd={() => createDialog.open({ cmId: now.who })}
            />
          </div>
        )}
      </div>
    )
  }

  const page = (
    // The bar for ticked rows floats over the page's end. Its room is there as soon as staff select, so a tick put on
    // or taken off moves nothing.
    <div className={ticked ? 'pb-20' : undefined}>
      <Card className="overflow-hidden">
        <ToolbarRow
          variant="listCard"
          rightMin={300}
          right={
            <>
              {steps.undo.count > 0 && (
                <button
                  type="button"
                  className={KIT_BTN2}
                  title={steps.undo.last}
                  disabled={steps.undo.busy}
                  onClick={steps.undo.run}
                >
                  <Undo2 />
                  Undo ({steps.undo.count})
                </button>
              )}
              <ToolbarSearch
                width={200}
                minWidth={120}
                type="text"
                placeholder="Camper, friend or both"
                value={find}
                onChange={(e) => go({ find: e.target.value, open: '' })}
                clear={
                  find
                    ? {
                        type: 'button',
                        title: 'Clear',
                        onClick: () => go({ find: '', open: '' }),
                      }
                    : undefined
                }
              />
              <button type="button" className={KIT_BTN} onClick={() => createDialog.open({})}>
                <Plus />
                Add a request
              </button>
            </>
          }
        >
          <Segmented<ListName | 'search'>
            label="Show"
            value={searching ? 'search' : list}
            onChange={(to) => to !== 'search' && openList(to)}
            options={[
              { value: 'pending', label: 'Pending', count: ready ? waiting.length : null },
              { value: 'all', label: 'All', count: ready ? requests.length : null },
            ]}
          />
          {searching && ready && (
            <ToolbarText variant="listCount">
              {items.filter((i) => i.r).length} with “{find.trim()}”
            </ToolbarText>
          )}
          {queue && ready && (waiting.length > 0 || filters.kind) && (
            <Picker
              label="Reason"
              value={filters.kind}
              onChange={(kind) => narrowTo({ kind })}
              options={[
                { value: '' as const, label: 'Any reason', count: waiting.length },
                ...KINDS.map((k) => ({
                  ...k,
                  count: waiting.filter((r) => kindOf(r) === k.value).length,
                })).filter((k) => k.count > 0 || k.value === filters.kind),
              ]}
            />
          )}
          {list === 'all' && !searching && ready && (
            <>
              <PickerMulti
                label="Status"
                noun="statuses"
                none="Any status"
                values={filters.statuses}
                onChange={(statuses) => narrowTo({ statuses })}
                options={STATUSES.map((value) => ({
                  value,
                  label: STATUS_LABEL[value] ?? value,
                  count: count((r) => r.status === value),
                }))}
              />
              <PickerMulti
                label="Type"
                noun="types"
                none="Any type"
                values={filters.types}
                onChange={(types) => narrowTo({ types })}
                options={REQUEST_TYPE_OPTIONS.map(({ value, label }) => ({
                  value: value,
                  label,
                  count: count((r) => r.request_type === value),
                }))}
              />
              <PickerMulti
                label="Source"
                noun="sources"
                none="Any source"
                values={filters.sources}
                onChange={(sources) => narrowTo({ sources })}
                options={SOURCES.map((value) => ({
                  value,
                  label: formatSourceField(value),
                  count: count((r) => sourcesOf(r).includes(value)),
                })).filter((o) => o.count > 0 || filters.sources.includes(o.value))}
              />
            </>
          )}
          {!searching && ready && (ticked !== undefined || items.length > 0) && (
            <button
              type="button"
              className={KIT_BTN2}
              onClick={() => setTicked(ticked ? undefined : new Set())}
            >
              {ticked ? (
                <>
                  <X />
                  Stop selecting
                </>
              ) : (
                'Select'
              )}
            </button>
          )}
        </ToolbarRow>
        {body()}
      </Card>

      {picked.length > 0 && !searching && (
        <ToolbarRow
          variant="picked"
          role="toolbar"
          aria-label={`Bulk actions for ${String(picked.length)} selected requests`}
        >
          <ToolbarText variant="picked">
            <Users className="text-primary h-4 w-4 flex-shrink-0" />
            <span>{picked.length} selected</span>
          </ToolbarText>
          <div className="flex items-center gap-2">
            <button type="button" className={KIT_BTN} onClick={() => void bulk('approve')}>
              <CheckCircle />
              Approve
            </button>
            {canMerge && (
              <button type="button" className={KIT_BTN} onClick={() => openMerge(picked)}>
                <GitMerge />
                Merge
              </button>
            )}
            <button type="button" className={KIT_BTN_DANGER} onClick={() => void bulk('decline')}>
              <XCircle />
              Decline
            </button>
          </div>
        </ToolbarRow>
      )}

      {/* Always mounted, so closing it has something to fade (kindred#2538). */}
      <CreateRequestModal
        sessionId={sessionId}
        year={year}
        requesterCmId={createDialog.data?.cmId}
        isOpen={createDialog.isOpen}
        nonce={createDialog.nonce}
        onClose={() => createDialog.close()}
      />
      {panelFor !== null && (
        <CamperDetailsPanel
          camperId={String(panelFor)}
          onClose={() => setPanelFor(null)}
          openedFromSessionCmId={sessionId}
        />
      )}
      {mergeDialog.data !== null && (
        <MergeRequestsModal
          isOpen={mergeDialog.isOpen}
          nonce={mergeDialog.nonce}
          afterLeave={mergeDialog.afterLeave}
          onClose={() => mergeDialog.close()}
          requests={mergeDialog.data.requests}
          offer={mergeDialog.data.offer}
          onMergeComplete={() => {
            mergeDialog.close()
            // Only the merged ones: staff may have opened another session since.
            const merged = mergeDialog.data?.requests.map((r) => r.id) ?? []
            setTicked((was) => was && new Set([...was].filter((id) => !merged.includes(id))))
            toast.success('Requests merged successfully')
          }}
        />
      )}
      {splitDialog.data !== null && (
        <SplitRequestModal
          isOpen={splitDialog.isOpen}
          nonce={splitDialog.nonce}
          afterLeave={splitDialog.afterLeave}
          onClose={() => splitDialog.close()}
          request={splitDialog.data}
          {...splitSources}
          onSplitComplete={() => {
            splitDialog.close()
            toast.success('Request split successfully')
          }}
        />
      )}
      {held && (
        <RepeatedRequestDialog
          existing={held.existing}
          sourceField={held.request.source_field}
          onCancel={dropHeld}
          onMerge={mergeHeld}
          onProceed={proceed}
        />
      )}
    </div>
  )

  return (
    <Busy
      busy={false}
      what={undefined}
      refreshFailed={
        read.isRefetchError ||
        namesFailed ||
        names.isRefetchError ||
        placesFailed ||
        placed.isRefetchError
      }
      failedWords={
        namesFailed
          ? unreadWords("Couldn't load the campers' names.", read.isRefetchError)
          : placesFailed
            ? unreadWords(
                "Couldn't load where friends from other sessions are.",
                read.isRefetchError
              )
            : undefined
      }
      onRetry={() => {
        if (read.isRefetchError) void read.refetch()
        if (namesFailed || names.isRefetchError) void names.refetch()
        if (placesFailed || placed.isRefetchError) void placed.refetch()
      }}
    >
      {page}
    </Busy>
  )
}
