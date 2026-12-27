import { useEffect, useRef, useState, type ReactNode } from 'react'

import type { ApiAidHouseholdPage } from '../../../types/api-types'
import { buildCsvContent, downloadCsv } from '../../../utils/csvExport'
import { CsvButton } from '../../../kit/CsvButton'
import { withLinkLine } from '../../../kit/csv'
import { PageTab, PAGE_TAB_BAR, PAGE_TAB_PART } from '../../../kit/PageTab'
import { StatusPill } from '../../../kit/Pills'
import { historyLines, historyMeta } from './historyWords'
import {
  historyCsv,
  householdCsvName,
  multiHousehold,
  postingsCsv,
  type CsvTable,
} from './householdModel'
import {
  GrantsPostingsPanel,
  HistoryPanel,
  IncomePanel,
  LinksPanel,
  type CorrectRender,
  type FormStripRender,
  type HouseholdGrantForms,
} from './HouseholdSections'
import { HH_CARD } from '../../../kit/kitStyles'
import { grantsTabMeta, incomeTabMeta, openFlagCount } from './incomeModel'
import { FIRST_PAST_SEASON } from './pastSeasonsModel'
import { PastSeasonsDownload, PastSeasonsPanel } from './PastSeasonsPanel'

type TabKey = 'income' | 'grants' | 'links' | 'past' | 'history'

const INCOME_HASH = '#income'
// CS-30: the grant-before-offer hold's "Place on a Camper ↓" lands on the Grants tab, where that button is.
const TAB_BY_HASH: Readonly<Record<string, TabKey>> = {
  [INCOME_HASH]: 'income',
  '#grants': 'grants',
}
const tabOfHash = (hash: string): TabKey | null => TAB_BY_HASH[hash] ?? null

function download(table: CsvTable, filename: string) {
  downloadCsv(
    buildCsvContent(table.headers, withLinkLine(table.rows, window.location.href)),
    filename
  )
}

/** The tab a family's page has open, and the link it was open under: the page holds it over a season change. */
export interface KeptTab {
  readonly household: number
  readonly hash: string
  readonly tab: TabKey | null
}

/**
 * The default: a link that lands at #income or #grants opens that tab; otherwise a flag opens Income (as the
 * receipt opens itself on a hold, D34). Nothing else opens by itself: an Expected chip does not open Grants.
 */
function defaultTab(page: ApiAidHouseholdPage, hash: string): TabKey | null {
  return tabOfHash(hash) ?? (openFlagCount(page) > 0 ? 'income' : null)
}

/** The tab a family's page starts on: the one kept open for this family, unless a new link names another. */
function startTab(page: ApiAidHouseholdPage, hash: string, kept: KeptTab | null): TabKey | null {
  if (kept?.household !== page.household_cm_id) return defaultTab(page, hash)
  const landed = hash === kept.hash ? null : tabOfHash(hash)
  return landed ?? kept.tab ?? defaultTab(page, hash)
}

/**
 * The lower card: Income · Grants and postings · Linked households · Past seasons · History, one open at a time
 * (owner pick 10-04: income (e) "Tabs + exceptions"; N8–N10, O4, O9).
 *
 * ⚠ The open tab is component state, keyed by household, not a URL param, which CLAUDE.md asks of
 * tabs. Deliberately: the default is the data's (a flag opens Income; nothing open otherwise), and
 * `#income` and `#grants` already name the places a link lands. A URL param would either pin a stale
 * default into every walked-to family's link or need clearing on each step of the queue walk.
 *
 * A season change draws the page's body afresh, so what is typed in a panel goes. The open tab stays: the page holds it
 * (`kept`, `onKeep`), also while the other season loads.
 */
export function HouseholdTabs(props: {
  page: ApiAidHouseholdPage
  correct?: CorrectRender | undefined
  formStrip?: FormStripRender | undefined
  /** The Grants tab's two grant buttons, for casework (rulings:340). */
  grantForms?: HouseholdGrantForms | undefined
  programNames: Readonly<Record<string, string>>
  hash: string
  kept?: KeptTab | null
  onKeep?: ((tab: KeptTab) => void) | undefined
}) {
  // A new family (the queue walk's step) starts from its own default.
  return <Tabs key={props.page.household_cm_id} {...props} />
}

function Tabs({
  page,
  correct,
  formStrip,
  grantForms,
  programNames,
  hash,
  kept = null,
  onKeep,
}: {
  page: ApiAidHouseholdPage
  correct?: CorrectRender | undefined
  formStrip?: FormStripRender | undefined
  /** The Grants tab's two grant buttons, for casework (rulings:340). */
  grantForms?: HouseholdGrantForms | undefined
  programNames: Readonly<Record<string, string>>
  hash: string
  kept?: KeptTab | null
  onKeep?: ((tab: KeptTab) => void) | undefined
}) {
  // Frozen at the family's first render: a correction that resolves the flag does not shut the
  // panel under the hand that made it.
  const [picked, setOpen] = useState<TabKey | null>(() => startTab(page, hash, kept))
  const household = page.household_cm_id
  useEffect(() => onKeep?.({ household, hash, tab: picked }), [onKeep, household, hash, picked])
  const card = useRef<HTMLElement>(null)

  // A hash that turns to #income after load (a router navigation to this same page) opens Income;
  // adjusted while rendering, as React's "storing information from previous renders".
  const [seenHash, setSeenHash] = useState(hash)
  if (hash !== seenHash) {
    setSeenHash(hash)
    const landed = tabOfHash(hash)
    if (landed !== null) setOpen(landed)
  }

  // "Enter the Income ↓" (and "Place on a Camper ↓") is a plain hash link: a second click on the same hash changes
  // no location, so the page listens for the click itself, opens the tab and scrolls to it.
  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const target = event.target instanceof Element ? event.target.closest('a') : null
      const href = target?.getAttribute('href') ?? ''
      const at = href.lastIndexOf('#')
      const landed = at < 0 ? null : tabOfHash(href.slice(at))
      if (landed === null) return
      setOpen(landed)
      card.current?.scrollIntoView({ block: 'start' })
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [])

  const income = incomeTabMeta(page)
  const grants = grantsTabMeta(page)
  const lines = historyLines(page)
  const showLinks = multiHousehold(page) && page.links.length > 0

  const tabs: Array<{ key: TabKey; label: string; meta: ReactNode }> = [
    {
      key: 'income',
      label: 'Income',
      meta:
        income.flags > 0 ? (
          <StatusPill tone="amber">
            {income.flags === 1 ? '1 flag' : `${String(income.flags)} flags`}
          </StatusPill>
        ) : (
          <span className={PAGE_TAB_PART.foldMeta}>{income.words}</span>
        ),
    },
    {
      key: 'grants',
      label: 'Grants and postings',
      meta: (
        <>
          <span className={PAGE_TAB_PART.foldMeta}>
            {grants.words}
            {grants.expected > 0 ? ' ·' : ''}
          </span>
          {grants.expected > 0 && (
            <span className={PAGE_TAB_PART.foldMetaPills}>
              <StatusPill tone="sky">{`${String(grants.expected)} expected`}</StatusPill>
            </span>
          )}
        </>
      ),
    },
    ...(showLinks
      ? [
          {
            key: 'links' as const,
            label: 'Linked households',
            meta: <span className={PAGE_TAB_PART.foldMeta}>{page.links.length}</span>,
          },
        ]
      : []),
    // The first season kept has none before it (#3526).
    ...(page.year > FIRST_PAST_SEASON
      ? [
          {
            key: 'past' as const,
            label: 'Past seasons',
            meta: <span className={PAGE_TAB_PART.foldMeta}>since {String(FIRST_PAST_SEASON)}</span>,
          },
        ]
      : []),
    {
      key: 'history',
      label: 'History',
      meta: <span className={PAGE_TAB_PART.foldMeta}>{historyMeta(lines)}</span>,
    },
  ]
  // A tab this season does not have is shut: the page can turn to another season with it open.
  const open = tabs.some((t) => t.key === picked) ? picked : null

  return (
    <section id="income" ref={card} className={HH_CARD}>
      <div className={PAGE_TAB_BAR.fold}>
        {tabs.map((t) => (
          <PageTab
            key={t.key}
            look="fold"
            type="button"
            active={open === t.key}
            onClick={() => setOpen(open === t.key ? null : t.key)}
          >
            {t.label} {t.meta}
          </PageTab>
        ))}
        {open === 'grants' && (
          <span className="ml-auto self-center pr-1.5">
            <CsvButton
              onWhite
              label="Download Postings"
              onDownload={() => download(postingsCsv(page), householdCsvName(page, 'postings'))}
            />
          </span>
        )}
        {open === 'past' && (
          <span className="ml-auto self-center pr-1.5">
            <PastSeasonsDownload page={page} programNames={programNames} />
          </span>
        )}
        {open === 'history' && lines.length > 0 && (
          <span className="ml-auto self-center pr-1.5">
            <CsvButton
              onWhite
              label="Download History"
              onDownload={() => download(historyCsv(page), householdCsvName(page, 'history'))}
            />
          </span>
        )}
      </div>
      {open !== null && (
        <div data-testid="tab-panel" className="border-border mt-2.5 border-t pt-2">
          {open === 'income' && (
            <IncomePanel
              page={page}
              correct={correct}
              formStrip={formStrip}
              programs={programNames}
            />
          )}
          {open === 'grants' && (
            <GrantsPostingsPanel page={page} programNames={programNames} grantForms={grantForms} />
          )}
          {open === 'links' && <LinksPanel page={page} />}
          {open === 'past' && (
            <PastSeasonsPanel householdCmId={page.household_cm_id} programNames={programNames} />
          )}
          {open === 'history' && <HistoryPanel page={page} />}
        </div>
      )}
    </section>
  )
}
