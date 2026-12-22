/**
 * Picks the session another one continues: "Pick a match" and "Change link" both open it. Mount it while it is wanted.
 * It holds ids, never sessions or row numbers, so a refetch under it cannot make Enter link something else.
 */
import { Sparkle } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { DialogHead } from '../../kit/DialogHead'
import { MatchHead, MatchRow, MatchSearch } from '../../kit/MatchList'
import { Modal } from '../../kit/Modal'
import { KIT_BTN2, KIT_SMALL } from '../../kit/tokens'
import type { SessionLineageExplorerResponse } from '../../types/api-generated'
import {
  nightsText,
  refOf,
  sessionById,
  tabLabel,
  type EditRequest,
  type Session,
} from './lineageIndex'
import { pickerSections, type PickerRow } from './suggest'

export interface SessionPickerProps {
  readonly data: Pick<SessionLineageExplorerResponse, 'sessions' | 'tabs'>
  /** The session to link. The picker closes when the data no longer has it. */
  readonly id: string
  readonly saving: boolean
  /** Sent after `onClose`, so what it asks next is not under the picker. */
  readonly onEdit: (request: EditRequest) => Promise<void>
  readonly onClose: () => void
}

export function SessionPicker(props: SessionPickerProps) {
  const { data, id, onClose } = props
  const session = sessionById(data.sessions, id)
  const gone = session === undefined
  useEffect(() => {
    if (gone) onClose()
  }, [gone, onClose])
  return session ? <Picker key={id} {...props} session={session} /> : null
}

function Picker({
  data: { sessions, tabs },
  session,
  saving,
  onEdit,
  onClose,
}: SessionPickerProps & { readonly session: Session }) {
  const titleId = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const activeRow = useRef<HTMLButtonElement>(null)
  const before = session.season - 1

  const find = (words: string) => {
    const { likely, rest, skip } = pickerSections(session, sessions, words, tabs)
    const sections = [
      { title: `Likely matches in ${before}`, rows: likely },
      { title: `Everything else in ${before}`, rows: rest },
      {
        title: `Skip a season: ${tabLabel(tabs, session.tab)} sessions from ${before - 1}`,
        rows: skip,
      },
    ].filter((s) => s.rows.length > 0)
    return { sections, rows: sections.flatMap((s) => s.rows) }
  }
  const firstOf = (rows: readonly PickerRow[]) => rows[0]?.target.id ?? null

  const [query, setQuery] = useState('')
  const { sections, rows } = find(query)
  // The highlighted session. When it leaves the list nothing is highlighted, so Enter links nothing.
  const [active, setActive] = useState(() => firstOf(rows))
  useEffect(() => {
    const row = activeRow.current
    if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' })
  }, [active])

  const send = (request: EditRequest) => {
    onClose()
    void onEdit(request)
  }
  const link = (target: string) =>
    send({ action: 'link', ...refOf(session.id), target: refOf(target) })

  const search = (words: string) => {
    setQuery(words)
    setActive(firstOf(find(words).rows))
    if (list.current) list.current.scrollTop = 0
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const at = rows.findIndex((r) => r.target.id === active)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))
      setActive(rows[next]?.target.id ?? null)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const row = rows[at]
      if (row && !saving) link(row.target.id)
    }
  }

  const about = [
    String(session.season),
    tabLabel(tabs, session.tab),
    ...(session.nights === null ? [] : [nightsText(session.nights)]),
  ].join(', ')

  return (
    <Modal
      isOpen
      onClose={onClose}
      noPadding
      anchor="top"
      maxWidthClassName="max-w-[560px]"
      closeAlign="top"
      ariaLabelledBy={titleId}
      initialFocusRef={input}
      header={
        <DialogHead titleId={titleId} title={`Link ${session.name}`}>
          {`${about}. Choose the ${before} session it continues.`}
        </DialogHead>
      }
      footer={
        <div className="border-border bg-muted/40 flex items-center gap-3 border-t px-[18px] py-2.5">
          {session.state !== 'new' && (
            <button
              type="button"
              disabled={saving}
              className={`${KIT_BTN2} gap-1.5`}
              onClick={() => send({ action: 'new', ...refOf(session.id) })}
            >
              <Sparkle className="h-3.5 w-3.5" />
              New this year
            </button>
          )}
          <span className={`${KIT_SMALL} ml-auto`}>
            Up and down to move, Enter to link, Esc to close
          </span>
        </div>
      }
    >
      <div className="px-[18px] pt-2.5 pb-2">
        <MatchSearch
          ref={input}
          aria-label="Search sessions"
          placeholder={`Search ${before} sessions`}
          autoComplete="off"
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div ref={list} className="max-h-[calc(80vh-170px)] overflow-y-auto px-2.5 pb-2.5">
        {sections.map((section) => (
          <div key={section.title}>
            <MatchHead>{section.title}</MatchHead>
            {section.rows.map(({ target, score, why, current, best }) => (
              <MatchRow
                key={target.id}
                ref={target.id === active ? activeRow : null}
                title={target.name}
                detail={why}
                score={score}
                best={best ? 'Best match' : undefined}
                current={current ? 'Current link' : undefined}
                active={target.id === active}
                disabled={saving}
                onPick={() => link(target.id)}
              />
            ))}
          </div>
        ))}
        {sections.length === 0 && (
          <MatchHead>
            {query.trim()
              ? `No ${before} session matches “${query.trim()}”.`
              : `No ${before} session to link to.`}
          </MatchHead>
        )}
      </div>
    </Modal>
  )
}
