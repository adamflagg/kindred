import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react'
import { Link, useSearchParams } from 'react-router'

import { Permission } from '../../../../constants/permissions'
import { useAidAsOf } from '../../../../hooks/camperships/useAidAsOf'
import { useAppChromeHeight } from '../../../../hooks/useAppChromeHeight'
import { useAidApprovedRules, useAidRulesDraft } from '../../../../hooks/camperships/useAidRules'
import { useAidStartRulesFromLastYear } from '../../../../hooks/camperships/useAidRulesWrites'
import {
  useAidSessionCatalog,
  useAidSessionCatalogError,
} from '../../../../hooks/camperships/useAidSessionCatalog'
import { useAidSessionNames } from '../../../../hooks/camperships/useAidSessionNames'
import { useLodgingCancelledSessions } from '../../../../hooks/camperships/useLodgingCancelledSessions'
import { useYear } from '../../../../hooks/useCurrentYear'
import { useSeasonFacts } from '../../../../hooks/useSeasonFacts'
import { usePermissions } from '../../../../hooks/usePermissions'
import { hasStatus } from '../../../../services/camperships/aidApi'
import type {
  ApiAidApprovedRules,
  ApiAidFieldChange,
  ApiAidRulesDocument,
  ApiAidProgramProfile,
  ApiAidRulesDraft,
  ApiAidRulesSection,
  ApiAidValidationIssue,
} from '../../../../types/api-types'
import { QueryGuard } from '../../../../kit/QueryGuard'
import { aidHref } from '../../view/asOf'
import { KIT_BTN, KIT_LINK, KIT_META, KIT_SMALL } from '../../../../kit/tokens'
import { DefinitionNotes } from '../../../../kit/DefinitionNotes'
import { EmptyPanel } from '../../../../kit/States'
import { ApprovePanel, SeasonNotice, UnlockPanel } from '../SeasonChrome'
import { useSeasonChrome } from '../seasonChrome'
import { AidDeadlineCard } from './AidDeadlineCard'
import { BudgetPointer } from './BudgetPointer'
import { Chapter } from './Chapter'
import { ChapterBar } from './ChapterBar'
import { DiscardDraft } from './DiscardDraft'
import { LeadLine, type LeadState } from './LeadLine'
import { HOLD_WORDS } from './leadWords'
import { sectionContent } from './rulesDraft'
import {
  CHAPTERS,
  GRID_PARTS,
  RULES_FOOTNOTES,
  chapterOfSection,
  chapterSummary,
  defaultOpen,
  parseOpenChapters,
  sectionsOf,
  toggleChapter,
} from './rulesLayout'
import {
  groupWords,
  isNote,
  isRulesSection,
  keyLabel,
  offeredSessionIds,
  rulesVocabulary,
  sectionIssues,
  stampOf,
  statusWords,
  versionWords,
  type RulesNames,
  type RulesVocabulary,
  type StatusWords,
} from './rulesModel'
import { bandsIn, gridClasses, notedCells, warnedCells } from './tierGrid'
import type { EditContext } from './sectionEdit'
import { ProgramsCostsCard, combinedStatus } from './ProgramsCostsCard'
import { ProgramsCostsEditor } from './ProgramsCostsEditor'
import { RulesSectionEditor, type EditorBody } from './RulesSectionEditor'
import { SaveTurnProvider } from './SaveTurnProvider'
import { CardBody, SectionCard } from './SectionCard'
import { TierGridCard, TierGridTable, type GridPart } from './TierGridCard'
import { TiersEditor } from './TiersEditor'
import { TEXT_LOOK } from '../../../../kit/textLooks'

const PATH = '/aid/season/rules'
const NO_CANCELLED: ReadonlySet<number> = new Set()

/**
 * The cards being edited (owner 2026-10-14: several at once). A save sends only its own section, under that section's
 * fingerprint, against the version the editor opened (the server merges it into the draft it loads and refuses one
 * that moved), so editors on different cards can't overwrite each other. Programs and costs is 'programs'; the tier
 * grid card holds one of its parts at a time.
 */
type Editing = ReadonlySet<ApiAidRulesSection>
const NONE: Editing = new Set()

const SCROLL_KEYS: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
])
/** Whether this input scrolls the page by hand, rather than acting on something on it. */
function scrollsPage(event: Event): boolean {
  if (event instanceof KeyboardEvent) {
    // A key something on the page took (a picker's arrows), or Space pressing a button, scrolls nothing.
    if (event.defaultPrevented || !SCROLL_KEYS.has(event.key)) return false
    const takers = `input, textarea, select${event.key === ' ' ? ', button' : ''}`
    return !(event.target instanceof Element && event.target.closest(takers) !== null)
  }
  return event.type !== 'pointerdown' || event.target === document.documentElement
}

/** The chapter bar's height and the gap under it, as UNDER_BAR and Chapter's own scroll margin count it. */
const BAR_PX = 56
/** A jump lands a chapter or a card under the app header and the chapter bar (56px), not behind them. */
const UNDER_BAR = '[&_[data-card]]:scroll-mt-[calc(var(--app-chrome-h,0px)+56px)]'

type TablesProp = ComponentProps<typeof TierGridTable>['awardTables']
type ProgramsProp = Readonly<Record<string, { readonly equity_class?: string | null }>>

/** The opened tiers section as the tiers editor reads it. */
const bandsAndCeiling = (content: Record<string, unknown>) =>
  content as unknown as ComponentProps<typeof TiersEditor>['tiers']

function parseVersion(raw: string | null): number | null {
  return raw !== null && /^[1-9]\d*$/.test(raw) ? Number(raw) : null
}

/**
 * The rules reads are live (neither takes an as_of), but links here keep the page's as-of, so the
 * band's pill and the Remaining line keep the date the link carried (I6, D15).
 */
function useRulesHref() {
  const year = useYear()
  const asOf = useAidAsOf()
  const [params] = useSearchParams()
  return (extra: Record<string, string | null>) => {
    const kept: Record<string, string> = {}
    for (const key of ['show', 'version', 'section']) {
      const value = key in extra ? extra[key] : params.get(key)
      if (value !== null && value !== undefined) kept[key] = value
    }
    return aidHref(PATH, { year, asOf }, kept)
  }
}

/** A section served from another version than the header's says so (the server fills a never-priced section from its newest copy). */
function fromVersion(
  words: StatusWords,
  sectionVersion: number | null,
  headerVersion: number | null
): StatusWords {
  if (sectionVersion === null || headerVersion === null || sectionVersion === headerVersion) {
    return words
  }
  const from = `from v${String(sectionVersion)}`
  return { ...words, meta: words.meta === '' ? from : `${words.meta} · ${from}` }
}

/** The season's session names, for the rules' session ids (#15); undefined until they load. */
function useSessionNames() {
  return useAidSessionNames(useYear())
}

/** What the editor's lifted boxes offer (spec §6.2 F), read from the draft and the season's session names. */
function editContext(
  document: ApiAidRulesDraft['document'],
  sessionNames: ReadonlyMap<number, string> | undefined,
  vocabulary: Pick<RulesVocabulary, 'programs' | 'pools'>,
  retiredSessions: ReadonlySet<number>
): EditContext {
  const programs = Object.entries(document.programs as Record<string, ApiAidProgramProfile>)
  const claims = (program: ApiAidProgramProfile): number[] =>
    (program.session_cm_ids ?? []).map(Number)
  const ids = new Set([
    ...(sessionNames?.keys() ?? []),
    ...programs.flatMap(([, program]) => claims(program)),
  ])
  const classes = Object.keys(document.equity.weights ?? {})
  return {
    classes,
    classLabels: new Map(classes.map((c) => [c, keyLabel(c, vocabulary)])),
    pools: Object.entries((document.budget.pools ?? {}) as Record<string, { label: string }>).map(
      ([key, pool]) => ({
        key,
        label: pool.label,
      })
    ),
    // The season's sessions in the Camperships order (the names map iterates that way), less any CampMinder no longer
    // returns that no program lists (OD-08), then any id only a program claims.
    sessions: [
      ...offeredSessionIds(
        sessionNames?.keys() ?? [],
        retiredSessions,
        new Set(programs.flatMap(([, program]) => claims(program)))
      ),
      ...[...ids].filter((id) => !sessionNames?.has(id)).sort((a, b) => a - b),
    ].map((id) => ({ id, name: sessionNames?.get(id) ?? `Session ${String(id)}` })),
    // Open to aid, with a class (the mock's OFFSETTABLE); a program already offset stays offered so it can be unchecked.
    programs: programs
      .filter(([key, program]) => {
        if ((document.grants.offset_programs ?? []).includes(key)) return true
        return program.open_to_aid === true && program.equity_class !== null
      })
      .map(([key, program]) => ({ key, label: program.label })),
    claimed: new Set(programs.flatMap(([, program]) => claims(program))),
  }
}

/** A season with no rules: finance can start it from last season's (§7.5), every section a draft. */
function NoRulesYet({
  year,
  finance,
  onNotice,
}: {
  year: number
  finance: boolean
  onNotice: (notice: string | null) => void
}) {
  const start = useAidStartRulesFromLastYear()
  const [error, setError] = useState<string | null>(null)
  return (
    <EmptyPanel
      title={`No rules for ${String(year)} yet.`}
      action={
        <>
          {finance && (
            <button
              type="button"
              className={KIT_BTN}
              disabled={start.isPending}
              onClick={() => {
                setError(null)
                start.mutate(undefined, {
                  onSuccess: (created) =>
                    onNotice(
                      [
                        `Started ${String(year)} from ${String(year - 1)}'s rules: every section is a draft until approved.`,
                        ...(created.report.issues ?? [])
                          .filter((issue) => issue.severity === 'warning')
                          .map((issue) => issue.message),
                      ].join(' ')
                    ),
                  onError: (caught) => setError(caught.message),
                })
              }}
            >
              {start.isPending
                ? 'Starting…'
                : `Start ${String(year)} from ${String(year - 1)}'s Rules`}
            </button>
          )}
          {error !== null && <p className={`${TEXT_LOOK.amberNote} mt-2`}>{error}</p>}
        </>
      }
    />
  )
}

function Missing({ text, children }: { text: string; children?: ReactNode }) {
  return <EmptyPanel title={text} action={children} />
}

/** One section as a card shows it: its words, content (null: never approved), changes and issues. */
interface Shown {
  readonly section: ApiAidRulesSection
  readonly content: Record<string, unknown> | null
  readonly status: StatusWords
  /** When the status was stamped (locked, approved or last edited): `combinedStatus` picks the newer on a tie. */
  readonly stamp: string | null
  readonly changes: readonly ApiAidFieldChange[]
  readonly issues: readonly ApiAidValidationIssue[]
}

const NOT_APPROVED: StatusWords = { pill: 'Not approved yet', tone: 'muted', meta: '', note: null }
const isGridPart = (section: ApiAidRulesSection): section is GridPart =>
  (GRID_PARTS as readonly string[]).includes(section)

const shownFromDraft = (draft: ApiAidRulesDraft): Shown[] =>
  draft.sections.map((s) => ({
    section: s.section,
    content: sectionContent(draft.document, s.section),
    status: statusWords(s.status, s.changes.length),
    stamp: stampOf(s.status),
    changes: s.changes,
    issues: sectionIssues(draft.report.issues, s.section),
  }))

const shownFromApproved = (rules: ApiAidApprovedRules): Shown[] =>
  rules.sections.map((s) => ({
    section: s.section,
    content: s.content ?? null,
    status:
      s.content === null
        ? NOT_APPROVED
        : fromVersion(
            statusWords(
              {
                state: s.state,
                approved_by: s.approved_by,
                approved_at: s.approved_at,
                note: s.note,
                locked_at: s.locked_at,
              },
              null
            ),
            s.version,
            rules.version
          ),
    stamp: stampOf({ state: s.state, approved_at: s.approved_at, locked_at: s.locked_at }),
    changes: [],
    issues: [],
  }))

/** The approved sections as a document, for the grid's "was"; null while the tiers were never approved. */
const documentOfApproved = (rules: ApiAidApprovedRules | undefined): ApiAidRulesDocument | null => {
  if (rules === undefined) return null
  const entries = rules.sections.flatMap((s) =>
    s.content === null ? [] : [[s.section, s.content] as const]
  )
  return entries.some(([section]) => section === 'tiers')
    ? (Object.fromEntries(entries) as unknown as ApiAidRulesDocument)
    : null
}

function ChaptersBody({
  shown,
  draft,
  approvedRules,
  leadFor,
  finance,
  receipt,
  editing,
  setEditing,
  onNotice,
}: {
  shown: readonly Shown[]
  /** The draft read when this body shows the draft; null on the version in effect, a receipt, or the registrar's view. */
  draft: ApiAidRulesDraft | null
  approvedRules: ApiAidApprovedRules | undefined
  leadFor: (hold: 'edit' | 'approve' | null) => LeadState
  finance: boolean
  receipt: boolean
  editing: Editing
  setEditing: Dispatch<SetStateAction<Editing>>
  onNotice: (notice: string | null) => void
}) {
  const year = useYear()
  const chromeHeight = useAppChromeHeight()
  const asOf = useAidAsOf()
  const chrome = useSeasonChrome()
  const sessions = useSessionNames()
  // Programs and costs' two reads live here, beside the names, so the card and its editor take them as props.
  const catalog = useAidSessionCatalog(year)
  const catalogError = useAidSessionCatalogError(year)
  // Sessions CampMinder no longer returns (OD-08): the Rules editor stops offering them to a program.
  const retiredSessions: ReadonlySet<number> = new Set(
    (catalog ?? []).filter((s) => s.retired === true).map((s) => s.cmId)
  )
  const cancelled = useLodgingCancelledSessions(year)
  // The season record's prices: the card and its editor show them read-only; set on Manage › Registration (#3048).
  const seasonFacts = useSeasonFacts(year)
  const [params, setSearchParams] = useSearchParams()
  const [inView, setInView] = useState<number | null>(null)
  // The chapter a chip or a `?section=` link jumped to: it stays the current one until the reader scrolls, even when it is
  // too near the end of the page to reach the top.
  const jumpedTo = useRef<number | null>(null)
  // Where a jump to a folded chapter lands: it waits for the chapter to be drawn open.
  const landing = useRef<{ n: number; id: string } | null>(null)
  // The discard question lives on the chapter bar (mock P.discardAsk): the bar steps Open All / Close All aside. It
  // holds the draft version it asks about, so a refetch that brings a newer draft can't inherit it (CodeRabbit #3116).
  const [askingFor, setAskingFor] = useState<number | null>(null)
  // What the tiers editor would save (null while a box can't be read): Save sends it, and the grid follows it live.
  const [tiersContent, setTiersContent] = useState<Record<string, unknown> | null>(null)
  // A new version one of this page's saves started: another open editor's save may go onto it (RulesSectionEditor).
  const [carried, setCarried] = useState<{ from: number; to: number } | null>(null)
  const sectionParam = params.get('section')
  const budgetHref = aidHref('/aid/season/rounds-budget', { year, asOf })
  const grantsHref = aidHref('/aid/money/funders', { year, asOf })

  const contents = new Map(shown.map((s) => [s.section, s.content]))
  // The groups the server derived from the pools (A3): the draft's, or the version in effect's.
  const groups = draft?.groups ?? approvedRules?.groups ?? []
  const statuses = new Map(shown.map((s) => [s.section, s.status]))
  const names: Omit<RulesNames, 'section'> = rulesVocabulary(
    (section) => contents.get(section) ?? undefined,
    sessions
  )
  const live = asOf.kind === 'live'
  // Where a card can be edited at all; while the Approve panel is open Edit… stays in view, greyed, saying why (owner
  // 2026-10-14: never hidden). Another card being edited holds nothing: each card has its own editor.
  const canEdit = finance && live && !receipt && !chrome.locked
  const editOff = chrome.approving ? HOLD_WORDS.approve : null

  // Open: the link's list, else the chapters holding a draft section or an issue; a named section's chapter, and the
  // chapter being edited, stay open.
  const explicit = parseOpenChapters(params.get('open'))
  const forced = [
    ...[...editing].map((section) => chapterOfSection(section)?.n),
    ...(explicit === null && isRulesSection(sectionParam)
      ? [chapterOfSection(sectionParam)?.n]
      : []),
  ].filter((n): n is number => n !== undefined)
  const open = [...new Set([...(explicit ?? defaultOpen(draft)), ...forced])]

  const writeOpen = (list: readonly number[]) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('open', list.join(','))
        return next
      },
      { replace: true }
    )

  useEffect(() => {
    if (sectionParam === null) return
    jumpedTo.current = isRulesSection(sectionParam)
      ? (chapterOfSection(sectionParam)?.n ?? null)
      : null
    const id =
      sectionParam === 'budget'
        ? 'budget-pointer'
        : isRulesSection(sectionParam)
          ? isGridPart(sectionParam)
            ? 'card-tiergrid'
            : sectionParam === 'programs' || sectionParam === 'cost'
              ? 'card-programs_costs'
              : `card-${sectionParam}`
          : null
    if (id !== null) document.getElementById(id)?.scrollIntoView({ block: 'start' })
  }, [sectionParam])

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    // The current chapter is the top one still showing under the app header and the chapter bar.
    const showing = new Set<number>()
    const mark = () => {
      if (showing.size === 0) return
      const jumped = jumpedTo.current
      setInView(jumped !== null && showing.has(jumped) ? jumped : Math.min(...showing))
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const n = Number((entry.target as HTMLElement).dataset['chapter'])
          if (Number.isNaN(n)) continue
          if (entry.isIntersecting) showing.add(n)
          else showing.delete(n)
        }
        mark()
      },
      { rootMargin: `-${String(chromeHeight + BAR_PX)}px 0px 0px 0px` }
    )
    for (const chapter of CHAPTERS) {
      const element = document.getElementById(`chap-${String(chapter.n)}`)
      if (element !== null) observer.observe(element)
    }
    // A scroll that ends a jump may bring no chapter on or off the page, so it marks the top one itself. The jump's own
    // scroll marks nothing: the observer hasn't seen the new chapter yet, and the one you left would flash.
    const onScroll = () => {
      if (jumpedTo.current === null) mark()
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', onScroll)
    }
  }, [chromeHeight])

  // What scrolls the page by hand ends a jump: the wheel, a scroll key outside a field, a press on the scrollbar (its
  // target is the root element). A click or typing in a card doesn't, though the card may grow and move the others.
  useEffect(() => {
    const scrolling = (event: Event) => {
      if (scrollsPage(event)) jumpedTo.current = null
    }
    const events = ['wheel', 'keydown', 'pointerdown'] as const
    for (const event of events) window.addEventListener(event, scrolling, { passive: true })
    return () => {
      for (const event of events) window.removeEventListener(event, scrolling)
    }
  }, [])

  // The editor ends with the draft body (a 404 season, the switch to the version in effect), never carried to a later one;
  // a year change while the draft stays remounts the editor fresh instead (its key carries the year).
  const drafting = draft !== null
  useEffect(() => {
    if (!drafting) return undefined
    return () => setEditing(NONE)
  }, [drafting, setEditing])

  /** To a chapter, or to a card in it. A folded one opens first: its cards aren't on the page until then. */
  const jump = (n: number, id = `chap-${String(n)}`) => {
    jumpedTo.current = n
    setInView(n)
    if (open.includes(n)) {
      document.getElementById(id)?.scrollIntoView({ block: 'start' })
      return
    }
    landing.current = { n, id }
    writeOpen([...open, n].sort((a, b) => a - b))
  }
  // Every render, not on a list: `open` is worked out anew each time, and nothing waits but right after a jump.
  useEffect(() => {
    const target = landing.current
    if (target === null || !open.includes(target.n)) return
    landing.current = null
    document.getElementById(target.id)?.scrollIntoView({ block: 'start' })
  })

  const startEdit = (section: ApiAidRulesSection) => {
    onNotice(null)
    if (draft === null) {
      // On the version in effect, Edit… switches to the draft and opens the editor there.
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('show')
          return next
        },
        { replace: true }
      )
    }
    // A fresh tiers editor starts from the saved tiers; opening another card leaves the tiers editor's typing be.
    if (section === 'tiers') setTiersContent(null)
    setEditing((open) => new Set([...open, section]))
  }

  /** An editor closed: saved (the draft it saved, which may be a new version) or cancelled (null). */
  const endEdit = (section: ApiAidRulesSection, saved: ApiAidRulesDraft | null) => {
    setEditing((open) => new Set([...open].filter((s) => s !== section)))
    if (section === 'tiers') setTiersContent(null)
    if (saved?.branched_from != null) setCarried({ from: saved.branched_from, to: saved.version })
  }

  /**
   * The tier grid card's editors (spec §6.2 E.2): the tiers editor with the grid following what it would save, or a
   * table's grid with a box in each cell that holds its own figure.
   */
  const gridBody = (part: GridPart, { content, seed, rebases, cell }: EditorBody) => {
    const tables = (value: unknown) => (value ?? {}) as TablesProp
    const programs = document_.programs as ProgramsProp
    // The saved draft's Round 1 marks stay while editing; they follow a save, not the typing (coordinator B1).
    // The grey ⚠ marks too (B3): both follow the saved draft's report.
    const roundOne = shownOf('award_tables')?.issues ?? []
    const warned = warnedCells(roundOne)
    const noted = notedCells(roundOne)
    const marks = [
      ...(warned.size > 0 ? ['⚠ marks the warnings'] : []),
      ...(noted.size > 0 ? ['grey ⚠ marks where the minimum decides,'] : []),
    ]
    const asSaved =
      marks.length === 0 ? null : (
        <p className={KIT_SMALL}>
          {`${marks.join(' and ')} as last saved, not what you have typed.`}
        </p>
      )
    if (part === 'tiers') {
      const live = bandsIn((tiersContent ?? document_.tiers) as Parameters<typeof bandsIn>[0])
      return (
        <div className="space-y-2">
          <TiersEditor
            // Its boxes hold their own text, so putting the edit on a newer draft starts them again, from both edits.
            key={rebases}
            tiers={bandsAndCeiling(content)}
            seed={bandsAndCeiling(seed)}
            onContent={setTiersContent}
            problem={null}
          />
          <TierGridTable
            bands={live}
            awardTables={tables(document_.award_tables)}
            appealTables={tables(document_.round2.tables)}
            classes={gridClasses(programs, document_.award_tables, groups)}
            warned={warned}
            noted={noted}
            label={groupWords(groups, names)}
          />
          {asSaved}
        </div>
      )
    }
    const round1 = part === 'award_tables'
    const awardTables = tables(round1 ? content : document_.award_tables)
    const appealTables = tables(round1 ? document_.round2.tables : content['tables'])
    return (
      <div className="space-y-2">
        <TierGridTable
          bands={bandsIn(document_.tiers)}
          awardTables={awardTables}
          appealTables={appealTables}
          classes={gridClasses(programs, awardTables, groups)}
          warned={warned}
          noted={noted}
          label={groupWords(groups, names)}
          control={(controlled, path) => (controlled === part ? cell(path) : undefined)}
        />
        {asSaved}
      </div>
    )
  }

  const editor = (section: ApiAidRulesSection) =>
    draft !== null && editing.has(section) ? (
      <RulesSectionEditor
        key={`${String(year)}:${section}`}
        section={section}
        draft={draft}
        names={{ ...names, section }}
        context={editContext(draft.document, sessions, names, retiredSessions)}
        renderBody={(body) =>
          isGridPart(section) ? (
            gridBody(section, body)
          ) : (
            <CardBody
              section={section}
              content={body.content}
              approved={approvedContent(section)}
              names={{ ...names, section }}
              changes={[]}
              details={false}
              dependentsMode={dependentsMode()}
              grantsHref={grantsHref}
              groups={groups}
              rowControl={body.control}
              cellControl={body.cell}
            />
          )
        }
        saveAs={section === 'tiers' ? { content: tiersContent } : undefined}
        carried={carried}
        // No "Saved to the rules draft" line to dismiss (owner 10-08): the switch above names the draft it landed in.
        onDone={(saved) => endEdit(section, saved)}
      />
    ) : undefined

  const byPart = <T,>(by: (section: ApiAidRulesSection) => T) =>
    Object.fromEntries(GRID_PARTS.map((part) => [part, by(part)])) as Record<GridPart, T>
  const shownOf = (section: ApiAidRulesSection) => shown.find((s) => s.section === section)
  const inEffect = documentOfApproved(approvedRules)
  const approvedContent = (section: ApiAidRulesSection): Record<string, unknown> | null =>
    draft === null
      ? null
      : (approvedRules?.sections.find((s) => s.section === section)?.content ?? null)
  const document_ =
    draft?.document ?? (Object.fromEntries(contents) as unknown as ApiAidRulesDocument)
  const gridReady =
    GRID_PARTS.every((part) => contents.get(part) != null) && contents.get('programs') != null
  const dependentsMode = (): string | null => {
    const value = contents.get('income')?.['dependents_mode']
    return typeof value === 'string' ? value : null
  }
  const approvedVersion = approvedRules?.version ?? draft?.approved_version ?? null

  const sectionCard = (section: ApiAidRulesSection) => {
    const s = shownOf(section)
    if (s === undefined) return null
    return (
      <SectionCard
        key={section}
        section={section}
        content={s.content ?? {}}
        approved={approvedContent(section)}
        approvedVersion={approvedVersion}
        names={{ ...names, section }}
        status={s.status}
        changes={s.changes}
        issues={s.issues}
        canEdit={canEdit}
        editOff={editOff}
        onEdit={() => startEdit(section)}
        dependentsMode={dependentsMode()}
        grantsHref={grantsHref}
        groups={groups}
      >
        {s.content === null ? (
          <p className={`${KIT_SMALL} mt-1`}>
            Not approved yet: this section shows here once finance approves it.
          </p>
        ) : (
          editor(section)
        )}
      </SectionCard>
    )
  }

  /**
   * Programs and costs: one card over the two sections (spec §5.2 A). Editing it is 'programs' in `editing`, as every
   * card's editor is, so chapter 5 stays open and Approve… waits.
   */
  const programsCostsCard = () => {
    const programs = shownOf('programs')
    const cost = shownOf('cost')
    const sections = (source: (section: ApiAidRulesSection) => unknown) => ({
      programs: source('programs'),
      cost: source('cost'),
      budget: source('budget'),
    })
    const inEffectSections =
      draft === null || approvedContent('programs') === null || approvedContent('cost') === null
        ? null
        : sections(approvedContent)
    const waiting = programs?.content == null || cost?.content == null
    return (
      <ProgramsCostsCard
        key="programs_costs"
        document={sections((section) => document_[section as keyof ApiAidRulesDocument] ?? null)}
        prices={seasonFacts.data?.prices}
        pricesError={seasonFacts.error?.message ?? null}
        approved={inEffectSections}
        approvedVersion={approvedVersion}
        groups={groups}
        sessions={catalog}
        sessionsError={catalogError?.message ?? null}
        cancelled={cancelled}
        status={combinedStatus(programs?.status ?? NOT_APPROVED, cost?.status ?? NOT_APPROVED, {
          programs: programs?.stamp ?? null,
          cost: cost?.stamp ?? null,
        })}
        issues={[...(programs?.issues ?? []), ...(cost?.issues ?? [])]}
        canEdit={canEdit && catalog !== undefined && !waiting}
        editOff={editOff}
        onEdit={() => startEdit('programs')}
        editor={
          waiting ? (
            <p className={`${KIT_SMALL} mt-1`}>
              Not approved yet: this card shows here once finance approves its sections.
            </p>
          ) : draft !== null && editing.has('programs') && catalog !== undefined ? (
            <ProgramsCostsEditor
              key={`${String(year)}:programs_costs`}
              draft={draft}
              prices={seasonFacts.data?.prices}
              groups={groups}
              sessions={catalog}
              cancelled={cancelled ?? NO_CANCELLED}
              onDone={(saved) => endEdit('programs', saved)}
            />
          ) : undefined
        }
      />
    )
  }

  const gridCard = () => {
    if (!gridReady) {
      return (
        <SectionCard
          key="tiergrid"
          section="tiers"
          content={{}}
          approved={null}
          names={{ ...names, section: 'tiers' }}
          status={statuses.get('tiers') ?? NOT_APPROVED}
          changes={[]}
          issues={[]}
          canEdit={false}
          onEdit={() => undefined}
        >
          <p className={`${KIT_SMALL} mt-1`}>
            Not approved yet: the tier grid shows here once finance approves its sections.
          </p>
        </SectionCard>
      )
    }
    const part = GRID_PARTS.find((p) => editing.has(p)) ?? null
    const node = part === null ? undefined : editor(part)
    return (
      <TierGridCard
        key="tiergrid"
        document={document_}
        approved={inEffect}
        approvedVersion={approvedVersion}
        names={{ ...names, section: 'award_tables' }}
        statuses={statuses}
        changesBySection={byPart((section) => shownOf(section)?.changes ?? [])}
        issuesBySection={byPart((section) => shownOf(section)?.issues ?? [])}
        canEdit={canEdit}
        editOff={editOff}
        onEdit={startEdit}
        editing={part !== null && node !== undefined ? { part, node } : null}
        label={groupWords(groups, names)}
        groups={groups}
      />
    )
  }

  const budget = shownOf('budget')
  const budgetDraft = draft?.sections.find((s) => s.section === 'budget')?.status.state === 'draft'
  const budgetErrors = (budget?.issues ?? []).filter((i) => i.severity === 'error').length

  const lead = leadFor(editing.size > 0 ? 'edit' : chrome.approving ? 'approve' : null)
  // Only a draft newer than the version in effect, and only where a card could be edited: live, not locked, not a
  // receipt (scan #3093). Mid-edit or mid-approval it stays on the bar, greyed, and the lead line beside it says why
  // (owner 2026-10-14): discarding under an open editor would leave its typing aimed at a version that is gone.
  const canDiscard =
    canEdit &&
    lead.kind === 'finance' &&
    lead.show === 'draft' &&
    lead.approvedVersion !== null &&
    lead.approvedVersion !== lead.draftVersion
  const discardOff = lead.kind === 'finance' && lead.hold !== null ? HOLD_WORDS[lead.hold] : null
  // The question never outlives its button (mock: show, edit and approve each clear P.discardAsk), or it would sit on
  // the bar with no Discard or Keep, and come back after a Cancel; nor its version, or Discard would send a newer one.
  const asking = canDiscard && discardOff === null && askingFor === lead.draftVersion
  if (askingFor !== null && !asking) setAskingFor(null)

  return (
    // One save at a time across the cards' editors (saveTurn).
    <SaveTurnProvider>
      <div
        className={`space-y-2.5 ${UNDER_BAR}`}
        // The app header's height: the sticky chapter bar sits under it, and jumps land below both (owner 2026-10-14).
        style={{ '--app-chrome-h': `${String(chromeHeight)}px` } as CSSProperties}
      >
        {/* The switch and Open All / Close All ride on the chapter bar's line (owner 10-08: buy the row back). */}
        <ChapterBar draft={draft} inView={inView} budgetHref={budgetHref} onJump={jump}>
          <LeadLine
            state={lead}
            asking={asking}
            onAll={(all) => writeOpen(all ? CHAPTERS.map((c) => c.n) : [])}
          >
            {canDiscard && lead.approvedVersion !== null && (
              <DiscardDraft
                key={lead.draftVersion}
                draftVersion={lead.draftVersion}
                approvedVersion={lead.approvedVersion}
                asking={asking}
                onAsk={(ask) => setAskingFor(ask ? lead.draftVersion : null)}
                off={discardOff}
              />
            )}
          </LeadLine>
        </ChapterBar>
        <ApprovePanel />
        <UnlockPanel />
        <SeasonNotice />
        <div className="space-y-[18px]">
          {(['Awards', 'Setup'] as const).map((group) => (
            <div key={group}>
              <div className={`${KIT_META} mb-1.5 font-bold`}>{group}</div>
              <div className="space-y-2">
                {CHAPTERS.filter((c) => c.group === group).map((chapter) => {
                  const sections = sectionsOf(chapter)
                  const listed = sections
                    .flatMap((s) => shownOf(s)?.issues ?? [])
                    .filter((i) => !isNote(i))
                  const errors = listed.filter((i) => i.severity === 'error').length
                  return (
                    <Chapter
                      key={chapter.n}
                      chapter={chapter}
                      open={open.includes(chapter.n)}
                      summary={chapterSummary(chapter, statuses, listed.length, errors)}
                      onToggle={() =>
                        writeOpen(
                          toggleChapter(open, chapter.n).split(',').filter(Boolean).map(Number)
                        )
                      }
                      onJumpGrid={
                        chapter.key === 'awards' ? () => jump(1, 'card-tiergrid') : undefined
                      }
                    >
                      {chapter.cards.map((card) =>
                        card === 'tiergrid' ? (
                          gridCard()
                        ) : card === 'programs_costs' ? (
                          programsCostsCard()
                        ) : card === 'aid_deadline' ? (
                          <AidDeadlineCard key={card} year={year} />
                        ) : (
                          sectionCard(card)
                        )
                      )}
                    </Chapter>
                  )
                })}
                {group === 'Setup' && (
                  <BudgetPointer
                    href={budgetHref}
                    draftPill={
                      budgetDraft && budget !== undefined ? budget.status.pill.toLowerCase() : null
                    }
                    errors={budgetErrors}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
        <DefinitionNotes notes={RULES_FOOTNOTES} />
      </div>
    </SaveTurnProvider>
  )
}

/**
 * Season › Rules (spec §6; D39, D76): the rules document as seven chapters of section cards under a sticky chapter bar,
 * each card with its status and who approved it. Finance (`rules`) reads the rules draft with its changes, or the
 * approved version, and writes to the draft: edits a card, approves sections, or starts an empty season from last
 * year's rules. Everyone else reads the approved version only, read only (D76). `?version=` is a receipt's link to the
 * version that priced it; `?section=` opens (and scrolls to) a card; `?open=` lists the open chapters;
 * `?show=approved` is finance's view of what the registrar sees.
 */
export function RulesTab() {
  const year = useYear()
  const [params] = useSearchParams()
  const { hasPermission } = usePermissions()
  const href = useRulesHref()
  const finance = hasPermission(Permission.FINANCIAL_AID_RULES)
  const version = parseVersion(params.get('version'))
  const show =
    finance && version === null && params.get('show') !== 'approved' ? 'draft' : 'approved'
  // Finance reads both: the draft for its words and marks, the version in effect for each card's "was".
  const approved = useAidApprovedRules(version, { enabled: true })
  const draft = useAidRulesDraft({ enabled: finance && version === null })
  // The page's chrome owns the notice and the Approve panel (spec §4); Rules reads them.
  const chrome = useSeasonChrome()
  const setNotice = chrome.setNotice
  // The cards being edited live here so they survive the switch from the version in effect to the draft.
  const [editing, setEditing] = useState<Editing>(NONE)
  // Lock Again closes the open editor (its Save would only meet the server's refusal); so does the unlock's 60 minutes running out.
  const [seenRelocks, setSeenRelocks] = useState(chrome.relocks)
  if (seenRelocks !== chrome.relocks) {
    setSeenRelocks(chrome.relocks)
    setEditing(NONE)
  }
  // Approve… waits while any card editor (the tiers editor too) is open: it would approve the draft without the typing.
  const setChromeEditing = chrome.setEditing
  const isEditing = editing.size > 0
  useEffect(() => {
    setChromeEditing(isEditing)
    return () => setChromeEditing(false)
  }, [isEditing, setChromeEditing])

  const chrome_ = (
    <>
      <ApprovePanel />
      <UnlockPanel />
      <SeasonNotice />
    </>
  )

  if (show === 'draft' && hasStatus(draft.error, 404) && !draft.data) {
    return (
      <div className="space-y-3">
        <LeadLine state={{ kind: 'none' }} onAll={() => undefined} />
        {chrome_}
        <NoRulesYet key={year} year={year} finance={finance} onNotice={setNotice} />
      </div>
    )
  }

  const leadFor = (hold: 'edit' | 'approve' | null): LeadState => {
    if (version !== null) {
      const copies = (approved.data?.sections ?? []).filter((s) => s.content !== null)
      return {
        kind: 'receipt',
        words: versionWords(version, copies),
        version,
        backHref: href({ version: null }),
      }
    }
    if (finance && draft.data !== undefined) {
      return {
        kind: 'finance',
        show,
        draftVersion: draft.data.version,
        approvedVersion: draft.data.approved_version ?? null,
        nextVersion: draft.data.next_version ?? undefined,
        hold,
        draftHref: href({ show: null }),
        approvedHref: href({ show: 'approved' }),
      }
    }
    return { kind: 'registrar', version: approved.data?.version ?? null }
  }

  if (show === 'draft') {
    return (
      <QueryGuard
        isLoading={draft.isLoading}
        error={draft.error}
        data={draft.data}
        label="the rules draft"
        onRetry={() => void draft.refetch()}
      >
        {(data) => (
          <ChaptersBody
            shown={shownFromDraft(data)}
            draft={data}
            approvedRules={approved.data}
            leadFor={leadFor}
            finance={finance}
            receipt={false}
            editing={editing}
            setEditing={setEditing}
            onNotice={setNotice}
          />
        )}
      </QueryGuard>
    )
  }
  if (hasStatus(approved.error, 404) && !approved.data) {
    return (
      <div className="space-y-3">
        {chrome_}
        <Missing
          text={
            version === null
              ? `No rules are in effect for ${String(year)} yet.`
              : `Rules v${String(version)} doesn't exist for ${String(year)}.`
          }
        >
          {version !== null && (
            <Link to={href({ version: null })} className={KIT_LINK}>
              Back to the rules in effect ›
            </Link>
          )}
        </Missing>
      </div>
    )
  }
  return (
    <QueryGuard
      isLoading={approved.isLoading}
      error={approved.error}
      data={approved.data}
      label="the rules"
      onRetry={() => void approved.refetch()}
    >
      {(data) => (
        <ChaptersBody
          shown={shownFromApproved(data)}
          draft={null}
          approvedRules={data}
          leadFor={leadFor}
          finance={finance}
          receipt={version !== null}
          editing={editing}
          setEditing={setEditing}
          onNotice={setNotice}
        />
      )}
    </QueryGuard>
  )
}
