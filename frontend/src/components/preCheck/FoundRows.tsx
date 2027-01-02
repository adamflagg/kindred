import { AlertTriangle } from 'lucide-react'
import { Chip } from '../../kit/Chip'
import {
  KIT_BAND_STOP,
  KIT_BAND_WARN,
  KIT_LINK_SM,
  KIT_OK_BG,
  KIT_OK_INK,
  KIT_POPEN_TEXT,
  KIT_STOP_INK,
  KIT_WARN_INK,
} from '../../kit/tokens'
import type { PendingRequest, PreCheckResults } from '../../services/solver'
import { formatSourceField } from '../../utils/formatSourceField'
import { CamperNameButton } from '../impossibility/CamperNameButton'
import { reasonAdvice, type DeadReason } from '../impossibility/reasonHints'
import type { DeadRequest, Findings } from './checks'
import { askedWords, friendOf, whyNot } from './deadWords'
import { flat } from './opposedWords'
import type { OpenRequests } from './OpposedRows'
import { CamperName, LINE, ROW_LIST, TWO_LINES } from './rows'

/** The server's sentence about the planned cabins, and the beds by area. */
export function RoomRows({
  findings: { room, willStop },
  statistics: { capacity_breakdown: beds },
}: {
  findings: Findings
  statistics: PreCheckResults['statistics']
}) {
  const areas = beds
    ? [
        { label: 'Boys', ...beds.boys },
        { label: 'Girls', ...beds.girls },
        ...(beds.ag && beds.ag.campers > 0 ? [{ label: 'All-gender', ...beds.ag }] : []),
      ]
    : []
  return (
    <>
      {room.map((sentence) => (
        <p
          key={sentence}
          className={`text-foreground flex items-start gap-2 px-4 py-2.5 ${willStop ? KIT_BAND_STOP : KIT_BAND_WARN} ${LINE}`}
        >
          <AlertTriangle
            className={`${willStop ? KIT_STOP_INK : KIT_WARN_INK} mt-0.5 h-4 w-4 flex-none`}
          />
          {sentence}
        </p>
      ))}
      {areas.length > 0 && (
        <div className="flex gap-2 px-4 py-2.5">
          {areas.map(({ label, campers, beds: of, sufficient }) => (
            <div
              key={label}
              className={`border-border text-foreground min-w-[170px] rounded-lg border px-2.5 py-1.5 ${KIT_POPEN_TEXT} ${sufficient ? KIT_OK_BG : KIT_BAND_WARN}`}
            >
              <div className="flex items-center justify-between">
                <span>{label}</span>
                <span className={`font-semibold ${sufficient ? KIT_OK_INK : KIT_WARN_INK}`}>
                  {sufficient ? '✓' : campers > of ? `${String(campers - of)} over` : 'shared beds'}
                </span>
              </div>
              <div className="text-sm font-semibold tabular-nums">
                {`${String(campers)} / ${String(of)} beds`}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

interface DeadProps {
  boardCmId: number
  onSelectCamper: (cmId: string) => void
}

function AskedFor({
  request,
  onSelectCamper,
}: {
  request: DeadRequest
  onSelectCamper: DeadProps['onSelectCamper']
}) {
  const { lead, friend, about, wrote } = askedWords(request)
  const { requestee } = request.item
  return (
    <>
      <span className="text-muted-foreground">{lead}</span>{' '}
      {friend && (
        <span className="font-semibold">
          {requestee ? (
            <CamperNameButton cmId={requestee.cm_id} name={friend} onSelect={onSelectCamper} />
          ) : (
            friend
          )}
        </span>
      )}
      {about && <span className="text-muted-foreground text-xs"> {about}</span>}
      {wrote}
    </>
  )
}

/** One reason: whose request, for whom, and why not. */
export function ReasonRows({
  requests,
  reason,
  boardCmId,
  onSelectCamper,
}: DeadProps & { requests: DeadRequest[]; reason: DeadReason }) {
  return (
    <div className="divide-border grid grid-cols-[minmax(190px,max-content)_fit-content(400px)_1fr_auto] gap-x-4 divide-y">
      {requests.map((request) => (
        <div
          key={request.item.request_id}
          className={`col-span-4 grid grid-cols-subgrid items-baseline px-4 py-1.5 ${LINE}`}
        >
          <CamperName camper={request.item.requester} onSelect={onSelectCamper} />
          <span className="text-foreground [overflow-wrap:anywhere]">
            <AskedFor request={request} onSelectCamper={onSelectCamper} />
          </span>
          <span className="text-foreground">{whyNot(request, reason, boardCmId)}</span>
          <span>
            {request.isOfNothing && (
              <Chip shape="pill" tone="red">
                gets nothing
              </Chip>
            )}
          </span>
        </div>
      ))}
    </div>
  )
}

/** The campers who get nothing: what they asked for, under it why it can't be, and what to do. */
export function NothingRows({
  campers,
  boardCmId,
  onSelectCamper,
}: DeadProps & { campers: DeadRequest[][] }) {
  return (
    <div className={ROW_LIST}>
      {campers.map((requests) =>
        requests[0] ? (
          <div key={requests[0].item.requester.cm_id} className={`${TWO_LINES} gap-y-1.5`}>
            {requests.map((request, i) => (
              <div key={request.item.request_id} className="contents">
                {i === 0 ? (
                  <CamperName camper={request.item.requester} onSelect={onSelectCamper} />
                ) : (
                  <span />
                )}
                <div className="text-foreground min-w-0 [overflow-wrap:anywhere]">
                  <div>
                    <AskedFor request={request} onSelectCamper={onSelectCamper} />
                  </div>
                  <div>{whyNot(request, null, boardCmId)}</div>
                </div>
                <span className="text-muted-foreground text-right">
                  {request.reasons[0] && reasonAdvice(request.reasons[0], friendOf(request))}
                </span>
              </div>
            ))}
          </div>
        ) : null
      )}
    </div>
  )
}

const WHERE: Record<string, string> = {
  bunk_request_form: 'From the form',
  staff_not_bunk_with: 'Staff’s “not bunk with”',
}
/** An age request is its family's own words; longer ones are cut, the Requests tab has them whole. */
const MOST = 70

function pendingWords({ request_type, requested_name, wrote }: PendingRequest): [string, string] {
  if (request_type !== 'age_preference')
    return [
      request_type === 'not_bunk_with' ? 'not with' : 'asked for',
      requested_name || 'a friend',
    ]
  const words = flat(wrote)
  return ['an age:', `“${words.length > MOST ? `${words.slice(0, MOST - 2)}...` : words}”`]
}

/** What waits on the Requests tab, by where it stands, and the way to it. */
export function PendingRows({
  findings: { pending, waiting },
  onOpen,
  onOpenPending,
}: {
  findings: Findings
  onOpen: OpenRequests | undefined
  onOpenPending: () => void
}) {
  const places = [...Map.groupBy(waiting, ({ source_field }) => source_field)]
  const notes = pending.length - waiting.length
  return (
    <div className={`flex items-baseline gap-4 px-4 py-2 ${LINE}`}>
      <div className="grid min-w-0 flex-1 grid-cols-[160px_minmax(0,1fr)] gap-x-3 gap-y-0.5">
        {places.map(([source, requests]) => (
          <div key={source} className="contents">
            <span className="text-muted-foreground">
              {WHERE[source] ?? formatSourceField(source)}{' '}
              <b className="text-foreground">{requests.length}</b>
            </span>
            <div>
              {requests.map((request) => {
                const [lead, words] = pendingWords(request)
                return (
                  <div key={request.request_id} className="text-foreground">
                    <CamperName
                      camper={request.camper}
                      onSelect={onOpen && (() => onOpen(request.camper, request.request_id))}
                    />{' '}
                    <span className="text-muted-foreground">{lead}</span> {words}
                  </div>
                )
              })}
            </div>
          </div>
        ))}
        {notes > 0 && (
          <div className="contents">
            <span className="text-muted-foreground">
              From notes <b className="text-foreground">{notes}</b>
            </span>
            <span className="text-muted-foreground">Notes are advice only.</span>
          </div>
        )}
      </div>
      <button type="button" className={`${KIT_LINK_SM} flex-none`} onClick={onOpenPending}>
        Open Pending
      </button>
    </div>
  )
}
