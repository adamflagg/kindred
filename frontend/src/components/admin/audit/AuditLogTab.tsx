/**
 * Manage > Audit Log (admin only): who did what to whose access, to the app's
 * settings, or behind the app, and when (spec 2026-09-26-admin-audit-log-design
 * §6, mockup v8 minus its "Mockup controls" rail).
 *
 * Filters and the page live in the URL. Sentences are built on the client from
 * the structured entry (auditSentences.ts). No expandable rows: hovering the
 * time shows the full date, seconds and IP.
 */
import { BUTTON_LOOK } from '../../../kit/buttonLooks'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'

import { useAuditLog, useAuditLogActors } from '../../../hooks/useAuditLog'
import {
  AUDIT_FILTER_TYPES,
  AUDIT_PER_PAGE_OPTIONS,
  type AuditEntry,
  type AuditFilterType,
  type AuditPerPage,
  type AuditQuery,
} from '../../../types/auditLog'
import { QueryGuard } from '../../../kit/QueryGuard'
import { Chip } from '../../../kit/Chip'
import type { ChipTone } from '../../../kit/chipLooks'
import { Modal } from '../../../kit/Modal'
import { Pagination } from '../../../kit/Pagination'
import { NativeSelect } from '../../../kit/NativeSelect'
import { Card } from '../../../kit/CardSurface'
import { StateLine } from '../../../kit/States'
import { ToolbarRow, ToolbarText } from '../../../kit/ToolbarParts'
import { ToolbarSearch } from '../../../kit/ToolbarSearch'
import { SwitchButton, SWITCH_WELL } from '../../../kit/SwitchButton'
import { TYPE_TONE } from './auditStyles'
import {
  TYPE_LABEL,
  actorLabel,
  describeEntry,
  fieldChanges,
  firstText,
  isLongValue,
  prettyPrintValue,
  sentenceText,
  whenLabel,
  whenTitle,
  type FieldChange,
  type SentencePart,
} from './auditSentences'
import { parseAuditQuery, selectType, serializeAuditQuery, updateAuditQuery } from './auditUrlState'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { TEXT_LOOK } from '../../../kit/textLooks'

const LOOK = TABLE_LOOK.audit

/** Fields shown inline before "show all N" (spec §6). */
const INLINE_FIELDS = 3
const SEARCH_DEBOUNCE_MS = 300

function Sentence({ parts }: { parts: SentencePart[] }) {
  return (
    <>
      {parts.map((part, i) => {
        const key = `${String(i)}-${part.kind}`
        switch (part.kind) {
          case 'strong':
            return <b key={key}>{part.text}</b>
          case 'chip':
            return (
              <Chip key={key} shape="md-1.5xpx-xs-m" tone="primary_12.primary.nodark">
                {part.text}
              </Chip>
            )
          case 'mono':
            return (
              <span key={key} className="font-mono text-xs">
                {part.text}
              </span>
            )
          default:
            return <span key={key}>{part.text}</span>
        }
      })}
    </>
  )
}

/**
 * One Before/After value. A LONG value (spec: kindred#2880 owner report — a long
 * unbroken string widened the column past its `w-[190px]`, a long value with
 * spaces made the row absurdly tall) clamps to ~3 lines and offers "full value"
 * instead of rendering raw; every value wraps rather than growing its column.
 */
function Value({
  value,
  tone,
  onShowFull,
}: {
  value: string | null
  tone: ChipTone
  onShowFull: () => void
}) {
  if (value === null) return <span className="text-muted-foreground">—</span>
  if (!isLongValue(value))
    return (
      <Chip shape="r-1.5xpx-inherit" tone={tone} className={TEXT_LOOK.valueWrap}>
        {value}
      </Chip>
    )
  return (
    <div>
      {/* No `block` here: it overrides the display: -webkit-box that line-clamp needs, and the value
          then renders at full height. */}
      <Chip
        shape="r-1.5xpx-inherit"
        tone={tone}
        className={`${TEXT_LOOK.valueWrap} ${TEXT_LOOK.valueClamp}`}
      >
        {value}
      </Chip>
      <button type="button" onClick={onShowFull} className={BUTTON_LOOK.linkXs}>
        full value
      </button>
    </div>
  )
}

/** The Before and After cells: up to three fields inline, then "show all N". */
function BeforeAfterCells({
  entry,
  changes,
  expanded,
  onExpand,
  onShowFull,
}: {
  entry: AuditEntry
  changes: FieldChange[]
  expanded: boolean
  onExpand: () => void
  onShowFull: (field: string) => void
}) {
  if (changes.length === 0) {
    return (
      <>
        <td className={`${LOOK.td} text-muted-foreground text-sm`}>—</td>
        <td className={`${LOOK.td} text-muted-foreground text-sm`}>—</td>
      </>
    )
  }
  const shown = expanded ? changes : changes.slice(0, INLINE_FIELDS)
  // A single field shows its name only on PB Admin rows, where the collection is arbitrary.
  const labelled = changes.length > 1 || entry.type === 'pb_admin'
  const side = (which: 'before' | 'after') =>
    shown.map((change) => (
      // `max-w-[190px]` belt-and-suspenders alongside the table's own `table-fixed`
      // column width — a long unbroken value must never widen this column.
      <div key={change.field} className="max-w-[190px] leading-snug">
        {labelled && <span className={`${TEXT_LOOK.monoNote} mr-1`}>{change.field}</span>}
        <Value
          value={change[which]}
          tone={
            which === 'before'
              ? 'red-100.noink.d-red-900_35.noink'
              : 'emerald-100.noink.d-emerald-900_35.noink'
          }
          onShowFull={() => onShowFull(change.field)}
        />
      </div>
    ))
  return (
    <>
      <td className={`${LOOK.td} text-sm`}>
        {side('before')}
        {!expanded && changes.length > INLINE_FIELDS && (
          <button type="button" onClick={onExpand} className={BUTTON_LOOK.linkXs}>
            show all {changes.length}
          </button>
        )}
      </td>
      <td className={`${LOOK.td} text-sm`}>{side('after')}</td>
    </>
  )
}

function AuditRow({
  entry,
  onShowFull,
}: {
  entry: AuditEntry
  onShowFull: (entry: AuditEntry, field: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const changes = fieldChanges(entry)
  return (
    <tr className={LOOK.row} data-testid="audit-row">
      <td
        className={`${LOOK.td} text-muted-foreground cursor-help whitespace-nowrap tabular-nums`}
        title={whenTitle(entry)}
      >
        {whenLabel(entry.created)}
      </td>
      <td className={LOOK.td}>
        <span className="block truncate" title={actorLabel(entry)}>
          {actorLabel(entry)}
        </span>
      </td>
      <td className={LOOK.td}>
        <Chip shape="full-2x0.5-xs-m+f+nowrap" tone={TYPE_TONE[entry.type]}>
          {TYPE_LABEL[entry.type]}
        </Chip>
      </td>
      <td className={LOOK.td}>
        <Sentence parts={describeEntry(entry)} />
        {entry.type === 'pb_admin' && entry.collection && (
          <div className={TEXT_LOOK.monoNote}>
            {entry.collection} {entry.record_id}
          </div>
        )}
      </td>
      <BeforeAfterCells
        entry={entry}
        changes={changes}
        expanded={expanded}
        onExpand={() => setExpanded(true)}
        onShowFull={(field) => onShowFull(entry, field)}
      />
    </tr>
  )
}

/**
 * The full Before/After view for one field (kindred#2880): the clamped preview's
 * "full value" control opens this, stacked at narrow widths, red/green kept, JSON
 * pretty-printed. One instance shared by every row, driven by `openView`/`view`.
 */
function FullValueDialog({
  view,
  isOpen,
  onClose,
  afterLeave,
}: {
  view: { entry: AuditEntry; field: string } | null
  isOpen: boolean
  onClose: () => void
  afterLeave: () => void
}) {
  const change = view
    ? (fieldChanges(view.entry).find((c) => c.field === view.field) ?? null)
    : null
  const title = view && change ? `${change.field} — ${sentenceText(describeEntry(view.entry))}` : ''
  return (
    <Modal isOpen={isOpen} onClose={onClose} afterLeave={afterLeave} title={title} size="lg">
      {change && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <div className={TEXT_LOOK.monoNote}>Before</div>
            <pre data-testid="audit-full-before" className={`${TEXT_LOOK.oldValueBlock} mt-1`}>
              {change.before === null ? '—' : prettyPrintValue(change.before)}
            </pre>
          </div>
          <div>
            <div className={TEXT_LOOK.monoNote}>After</div>
            <pre data-testid="audit-full-after" className={`${TEXT_LOOK.newValueBlock} mt-1`}>
              {change.after === null ? '—' : prettyPrintValue(change.after)}
            </pre>
          </div>
        </div>
      )}
    </Modal>
  )
}

export function AuditLogTab() {
  const [params, setParams] = useSearchParams()
  const query = parseAuditQuery(params)
  const [search, setSearch] = useState(query.q)
  // The URL can move under the box (back button, a pasted link): follow it.
  // Adjusted during render, React's pattern for state derived from a prop.
  const [urlQ, setUrlQ] = useState(query.q)
  if (query.q !== urlQ) {
    setUrlQ(query.q)
    setSearch(query.q)
  }

  const apply = (change: Partial<AuditQuery>) =>
    setParams(serializeAuditQuery(updateAuditQuery(query, change)))

  // The box writes the URL once typing pauses, replacing the history entry so
  // Back is not one step per keystroke.
  useEffect(() => {
    if (search === urlQ) return
    const timer = setTimeout(() => {
      setParams(
        (current) => serializeAuditQuery(updateAuditQuery(parseAuditQuery(current), { q: search })),
        { replace: true }
      )
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [search, urlQ, setParams])

  const log = useAuditLog(query)
  const actors = useAuditLogActors()
  const typeButtons: Array<AuditFilterType | 'all'> = ['all', ...AUDIT_FILTER_TYPES]
  const activeType =
    query.types.length === 1 ? query.types[0] : query.types.length === 0 ? 'all' : null

  // One full-value dialog shared by every row (kindred#2880), rather than one
  // Modal instance per row. `openView` drives `isOpen`; `displayView` is
  // retained until the leave transition completes (Modal's `afterLeave`) so
  // the dialog doesn't go blank mid-fade — same pattern as SessionView's
  // `releaseDiagnostics`.
  const [openView, setOpenView] = useState<{ entry: AuditEntry; field: string } | null>(null)
  const [displayView, setDisplayView] = useState<{ entry: AuditEntry; field: string } | null>(null)
  const showFullValue = (entry: AuditEntry, field: string) => {
    setDisplayView({ entry, field })
    setOpenView({ entry, field })
  }

  return (
    <div className="space-y-2">
      <Card surface="kit" pad="3" className="flex flex-wrap items-center gap-2.5">
        <ToolbarSearch
          variant="audit"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search a person, role, collection, record id or field…"
        />
        <div className={SWITCH_WELL['well-55']}>
          {typeButtons.map((type) => (
            <SwitchButton
              key={type}
              look="compact"
              type="button"
              on={activeType === type}
              onClick={() => apply({ types: selectType(type) })}
            >
              {type === 'all' ? 'All' : TYPE_LABEL[type]}
            </SwitchButton>
          ))}
        </div>
        <NativeSelect
          aria-label="Person"
          value={query.actor}
          onChange={(e) => apply({ actor: e.target.value })}
          look="auditPerson"
        >
          <option value="">Anyone</option>
          {(actors.data?.actors ?? []).map((a) => (
            <option key={a.email} value={a.email}>
              {firstText(a.name, a.email)}
            </option>
          ))}
        </NativeSelect>
        <div className={SWITCH_WELL['well-55']}>
          <SwitchButton
            look="compact"
            type="button"
            title="Include sign-ins"
            on={query.signIns}
            onClick={() => apply({ signIns: !query.signIns })}
          >
            Sign-ins
          </SwitchButton>
        </div>
      </Card>
      <ToolbarText variant="auditHint">
        Search matches who did it, who or what it was done to (name or email), role names,
        collection names, record ids and field names. It doesn&apos;t search the before/after
        values.
      </ToolbarText>

      <QueryGuard isLoading={log.isLoading} error={log.error} data={log.data} label="audit log">
        {(page) => (
          <>
            <ToolbarRow variant="auditCountLine">
              <span>
                {page.total} event{page.total === 1 ? '' : 's'}
              </span>
              <span>Admins only · entries can&apos;t be edited or deleted</span>
            </ToolbarRow>
            <div className={LOOK.wrap}>
              {page.items.length === 0 ? (
                <StateLine tone="muted" as="div" className="p-10 text-center">
                  No events match.
                </StateLine>
              ) : (
                <div className="overflow-x-auto">
                  {/* `table-fixed` pins every column to its `w-*`, including Before/After
                      — otherwise a long unbroken value grows the column instead of wrapping
                      inside it (kindred#2880). */}
                  <table className={LOOK.table}>
                    <thead className={LOOK.thead}>
                      <tr>
                        <th className={`${LOOK.th} w-[130px]`}>When</th>
                        <th className={`${LOOK.th} w-[140px]`}>Who</th>
                        <th className={`${LOOK.th} w-[100px]`}>Type</th>
                        <th className={LOOK.th}>What happened</th>
                        <th className={`${LOOK.th} w-[190px]`}>Before</th>
                        <th className={`${LOOK.th} w-[190px]`}>After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((entry) => (
                        <AuditRow key={entry.id} entry={entry} onShowFull={showFullValue} />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <Pagination
                page={query.page}
                perPage={query.perPage}
                total={page.total}
                perPageOptions={AUDIT_PER_PAGE_OPTIONS}
                previousLabel="← Newer"
                nextLabel="Older →"
                onPageChange={(p) => apply({ page: p })}
                onPerPageChange={(n) => apply({ perPage: n as AuditPerPage })}
              />
            </div>
          </>
        )}
      </QueryGuard>
      <FullValueDialog
        view={displayView}
        isOpen={openView !== null}
        onClose={() => setOpenView(null)}
        afterLeave={() => setDisplayView(null)}
      />
    </div>
  )
}
