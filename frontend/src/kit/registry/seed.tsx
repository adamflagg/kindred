import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  Copy,
  History,
  Info,
  ListTodo,
  Pencil,
  Tent,
} from 'lucide-react'
import { createElement, useState } from 'react'

import { BandTable } from '../BandTable'
import { ChoiceRow } from '../ChoiceRow'
import { ConfirmPopover } from '../ConfirmPopover'
import { FigureCards, FoldCard, Meter, SwatchLegend } from '../Cards'
import { CountBar } from '../CountBar'
import { CopyButton, CsvButton } from '../CsvButton'
import { Cut } from '../Cut'
import { DataTable, type DataColumn } from '../DataTable'
import { DefinitionNotes, DefRef } from '../DefinitionNotes'
import { DialogHead } from '../DialogHead'
import { DragTag } from '../DragTag'
import { Does, Effects } from '../Effects'
import { EditorActions, EditorCheck, EditorField, EditorForm, EditorGrid } from '../EditorLayout'
import { FloatingQueueBadge } from '../FloatingQueueBadge'
import { FoldPanel, FoldToggle } from '../FoldRow'
import { Card } from '../CardSurface'
import { HeroBar, HeroCard, HeroKeys, type HeroSegment } from '../HeroBar'
import { BeforeAfter, BeforeAfterRow } from '../BeforeAfter'
import { MatchHead, MatchRow, MatchSearch } from '../MatchList'
import { MenuRow } from '../MenuRow'
import { Modal, ModalBody } from '../Modal'
import { Money, MoneyCompact } from '../MoneyText'
import { NameChips, NameWithChip } from '../NameChips'
import { PageHead } from '../PageHead'
import { PairCard, PairFrame, PairGhost, PairTag } from '../PairedCards'
import { SidesGroup, SidesList, SidesRow } from '../SidesList'
import { NumberBox } from '../NumberBox'
import { Pagination } from '../Pagination'
import { Picker, PickerMulti } from '../Picker'
import { CancelMark, IdChip, StatusPill } from '../Pills'
import { RankList } from '../RankList'
import { ChangeBars } from '../ChangeBars'
import { SeasonTotalChart, SeasonWeekChart } from '../charts/SeasonCharts'
import { SeasonRing, SeasonRingKey } from '../charts/SeasonRing'
import { SeasonTable } from '../charts/SeasonTable'
import { seasonColor } from '../charts/seasonLook'
import { RegStatusMark } from '../RegStatusMark'
import { RetiredMark } from '../RetiredMark'
import { RowAction } from '../RowAction'
import { SectionHead } from '../SectionHead'
import { Segmented } from '../Segmented'
import { SeasonPairStrip } from '../SeasonPairStrip'
import { SessionChip } from '../SessionChip'
import { QueueChip, QueueDone, QueueItem, QueuePanel, QueueRail, QueueSection } from '../SideQueue'
import { SlideInPanel } from '../SlideInPanel'
import { SortableColumnHeader } from '../SortableColumnHeader'
import { PageBand } from '../PageBand'
import { TitleSwitcher } from '../TitleSwitcher'
import { Toolbar, ToolbarLabel, FilterChip } from '../Toolbar'
import { SeasonTimeline } from '../Timeline'
import { KIT_BTN_ICON } from '../tokens'
import { Tooltip } from '../Tooltip'
import { KitToaster } from '../Toaster'
import { showUndoToast } from '../undoToast'
import type { KitFamily } from './families'
import type { KitEntry } from './types'
import { WaitingLine, WaitingScope } from '../WaitingLine'
import { matchesSearch } from '../table'

// Registry files are data: every specimen is a function that returns an element, with no
// className (the registry sits outside Tailwind's sources) and no network.

interface Person {
  readonly first: string
  readonly last: string
}

const PEOPLE: Person[] = [
  { first: 'Emma', last: 'Johnson' },
  { first: 'Liam', last: 'Garcia' },
  { first: 'Olivia', last: 'Chen' },
]

const COLUMNS: Array<DataColumn<Person>> = [
  { key: 'first', header: 'First', value: (r) => r.first, searchable: true },
  { key: 'last', header: 'Last', value: (r) => r.last, searchable: true },
]

const OPTIONS = [
  { value: 'a', label: 'Session 1' },
  { value: 'b', label: 'Session 2' },
  { value: 'c', label: 'Session 3' },
]

const SEGMENTS: HeroSegment[] = [
  { key: 'done', value: 50, label: 'Done', figure: '50', tone: 'done' },
  { key: 'progress', value: 30, label: 'In progress', figure: '30', tone: 'progress' },
  { key: 'act', value: 20, label: 'Needs a look', figure: '20', tone: 'act' },
]

const noop = () => {}

/** Five weeks of two made-up seasons: this one has reached its fourth. */
const SEASON_DAYS = Array.from({ length: 35 }, (_, day) => ({
  day_offset: day,
  now: day <= 24 ? 40 + day * 2 + (day >= 14 ? 20 : 0) : null,
  then: 36 + day * 2 + (day >= 21 ? 18 : 0),
}))

function ModalSpecimen() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true)
        }}
      >
        Open
      </button>
      <Modal
        isOpen={open}
        onClose={() => {
          setOpen(false)
        }}
        title="Fictional dialog"
      >
        <p>Emma Johnson</p>
      </Modal>
    </>
  )
}

const STRIP_SEASONS = [
  { year: 2022 },
  { year: 2023 },
  { year: 2024, flagged: 3, title: '3 to link in 2024' },
  { year: 2025 },
  { year: 2026 },
  { year: 2027 },
]

function SeasonPairSpecimen({ start }: { start: number }) {
  const [left, setLeft] = useState(start)
  const [said, setSaid] = useState('')
  return (
    <div>
      <SeasonPairStrip
        label="Seasons"
        seasons={STRIP_SEASONS}
        left={left}
        onTurn={(next) => {
          setLeft(next)
          setSaid('')
        }}
        onEdge={(side) => {
          setSaid(side === 'right' ? '2027 is the newest season.' : '2022 is the first season.')
        }}
      />
      <small style={{ marginLeft: 8 }}>{said}</small>
    </div>
  )
}

function ScrimPanelSpecimen() {
  const [open, setOpen] = useState(true)
  return (
    <div style={{ position: 'relative', height: 256, overflow: 'hidden' }}>
      {open ? (
        <SlideInPanel
          identity="session-a"
          title="Session history"
          subtitle="Session A"
          ariaLabel="Session history"
          scrim
          onClose={() => {
            setOpen(false)
          }}
        >
          <p>Liam Garcia</p>
        </SlideInPanel>
      ) : (
        <button
          type="button"
          onClick={() => {
            setOpen(true)
          }}
        >
          Reopen panel
        </button>
      )}
    </div>
  )
}

function UndoToastSpecimen() {
  return (
    <>
      <KitToaster />
      <button
        type="button"
        onClick={() => {
          showUndoToast({ message: 'Linked Session B to Session A', onUndo: noop })
        }}
      >
        Show undo toast
      </button>
    </>
  )
}

function ListConfirmSpecimen() {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Link
      </button>
      <ConfirmPopover
        isOpen={open}
        anchorRect={{ top: 200, left: 200, width: 40, height: 20 }}
        message="Session B (2027) will continue Session A (2026)."
        itemsLabel="This also changes:"
        items={['Session C (2027) loses its link to Session B (2026).']}
        confirmLabel="Link"
        tone="approve"
        onConfirm={close}
        onCancel={close}
      />
    </>
  )
}

function WidePanelSpecimen() {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ position: 'relative', height: 256, overflow: 'hidden' }}>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <SlideInPanel
          identity="a"
          kicker="At Camp, part of Session D"
          title="Session history"
          subtitle="6 seasons, 2022 to 2027"
          sansTitle
          wide
          scrim
          ariaLabel="Session history"
          onClose={() => setOpen(false)}
        >
          Body
        </SlideInPanel>
      )}
    </div>
  )
}

function make(
  id: string,
  family: KitFamily,
  exp: string,
  note: string,
  nearest: string[],
  specimen: KitEntry['specimen']
): KitEntry {
  return { id, family, export: exp, status: 'final', origin: [], nearest, note, specimen }
}

export const entries: KitEntry[] = [
  make(
    'table.band-table',
    'table',
    'BandTable',
    'rows under green bands in a white card, headings over column groups, cells that run over several columns; no sort or search',
    ['table.household', 'table.data-table'],
    () => (
      <BandTable
        label="Seasons"
        minWidth={420}
        columns={[
          { key: 'season', head: 'Season', width: 80 },
          { key: 'camper', head: 'Camper', width: 160 },
          { key: 'r1', head: 'Round 1', width: 90, num: true, rule: true, group: 'Camp aid' },
          { key: 'total', head: 'Total', width: 90, num: true },
        ]}
        sections={[
          {
            key: 'summer',
            band: 'At Camp',
            rows: [
              {
                key: '2027',
                joined: true,
                cells: [
                  { content: '2027' },
                  { content: 'Emma' },
                  { content: '$900' },
                  { content: '$900', strong: true },
                ],
              },
              {
                key: 'note',
                cells: [{ content: '' }, { content: 'Emma is new.', span: 3, note: true }],
              },
              {
                key: '2025',
                cells: [
                  { content: '2025' },
                  { content: 'Emma' },
                  { content: 'rounds not recorded', words: true },
                  { content: '$700', strong: true },
                ],
              },
            ],
          },
        ]}
      />
    )
  ),
  make(
    'chart.meter-who-paid',
    'chart',
    'Meter',
    "who paid a price: the camp's green, outside grants' amber, the family's part left as the bare track",
    ['chart.meter'],
    () => (
      <Meter
        title="40% camp, 10% grants, 50% family"
        segments={[
          { tone: 'r1', left: 0, width: 40 },
          { tone: 'grants', left: 40, width: 10 },
        ]}
      />
    )
  ),
  make(
    'chart.rank-list',
    'chart',
    'RankList',
    'ranked places: the bar lies behind the name, count and share at the right; one row picked',
    ['chart.meter'],
    () => (
      <RankList
        label="Cities"
        tone="blue"
        rows={[
          { name: 'Riverside, CA', count: 32, percentage: 53.3 },
          { name: 'Hillcrest, OR', count: 20, percentage: 33.3 },
          { name: 'Springfield, IL', count: 8, percentage: 13.3 },
        ]}
        empty="No cities on file for 2026."
        onPick={noop}
        selected="Hillcrest, OR"
      />
    )
  ),
  make(
    'chart.season-total',
    'chart',
    'SeasonTotalChart',
    'seasons laid over each other by registration day: openings and today flagged, a ring where another season opened, each named at its end; drag to zoom',
    [],
    () => (
      <div>
        <SeasonTotalChart
          rows={SEASON_DAYS}
          lines={[
            { key: 'now', year: 2027, label: '2027', color: seasonColor(0), now: true },
            {
              key: 'then',
              year: 2026,
              label: '2026',
              color: seasonColor(1),
              now: false,
              lead: true,
            },
          ]}
          start="2026-11-04"
          range={[0, 34]}
          marks={[{ at: 14, text: 'Open to all', color: 'var(--opening-open)' }]}
          rings={[{ at: 21, y: 96, color: seasonColor(1), text: '2026 opens to all, day 22' }]}
          height={260}
        />
      </div>
    )
  ),
  make(
    'chart.season-ring',
    'chart',
    'SeasonRing',
    "a ring on a season's line, in its colour: a day that was another day for the season on screen",
    ['chart.season-total', 'chart.season-ring-key'],
    () => (
      <svg width={12} height={12}>
        <SeasonRing cx={6} cy={6} color={seasonColor(1)} />
      </svg>
    )
  ),
  make(
    'chart.season-ring-key',
    'chart',
    'SeasonRingKey',
    'the same ring in a line of words, once on the page, to say what it means',
    ['chart.season-ring'],
    () => (
      <p>
        <SeasonRingKey /> marks the day an earlier season opened to all.
      </p>
    )
  ),
  make(
    'chart.season-week',
    'chart',
    'SeasonWeekChart',
    'each week on its own: this season as columns, the others as a tick over the same week',
    ['chart.season-total'],
    () => (
      <div>
        <SeasonWeekChart
          rows={[1, 2, 3, 4].map((week) => ({
            week_number: week,
            now: 40 - week * 6,
            then: 30 - week * 3,
            is_partial: week === 4,
          }))}
          now={[{ key: 'now', year: 2027, label: '2027', color: seasonColor(0), now: true }]}
          priors={[{ key: 'then', year: 2026, label: '2026', color: seasonColor(1), now: false }]}
          start="2026-11-04"
          range={[1, 4]}
          marks={[]}
          height={260}
        />
      </div>
    )
  ),
  make(
    'chart.season-table',
    'chart',
    'SeasonTable',
    'the seasons beside a season chart: its key, picker, figures and hover card in one',
    ['legend.chart'],
    () => (
      <div style={{ width: 340 }}>
        <SeasonTable
          title="Day 53, week 8, today"
          caption="By that day of each season"
          columns={['That day', '2027 vs it']}
          rows={[
            {
              id: '2027',
              name: '2027',
              date: 'Dec 26',
              color: seasonColor(0),
              strong: true,
              cells: ['96', ''],
            },
            {
              id: '2026',
              name: '2026',
              date: 'Jan 3',
              color: seasonColor(1),
              cells: ['90', '+6'],
              pick: { label: '2026', onRemove: noop },
            },
          ]}
          add={{ options: [{ label: '2025' }], onAdd: noop }}
        />
      </div>
    )
  ),
  make(
    'chart.change-bars',
    'chart',
    'ChangeBars',
    'what changed between two counts: losses left of a middle line, gains right, one New and one Gone; one picked',
    ['chart.rank-list'],
    () => (
      <ChangeBars
        rows={[
          { name: 'Riverside, CA', then: 32, now: 25 },
          { name: 'Hillcrest, OR', then: 4, now: 0 },
          { name: 'Springfield, IL', then: 9, now: 15 },
          { name: 'Oak Valley, WA', then: 0, now: 2 },
          { name: 'Boston, MA', then: 3, now: 3 },
        ]}
        noun={{ one: 'city', many: 'cities' }}
        empty="No cities on file for 2027 or 2026."
        onPick={noop}
        selected="Hillcrest, OR"
      />
    )
  ),
  make(
    'switch.segmented-flagged',
    'switch',
    'Segmented',
    'a second, amber count in a segment (flagged); 0 draws nothing',
    ['switch.segmented'],
    () => (
      <Segmented
        label="Show"
        value="a"
        options={[
          { value: 'a', label: 'Session 1', count: 9, flagged: { count: 2, title: '2 to link' } },
          { value: 'b', label: 'Session 2', count: 4, flagged: { count: 1, title: '1 to link' } },
          { value: 'c', label: 'Session 3', count: 6 },
        ]}
        onChange={noop}
      />
    )
  ),
  make(
    'switch.season-pair-strip',
    'switch',
    'SeasonPairStrip',
    'the segmented well with a white two-page spread; click follows the year rule; nudges at either end',
    ['switch.segmented'],
    () => <SeasonPairSpecimen start={2025} />
  ),
  make(
    'switch.season-pair-strip-edge',
    'switch',
    'SeasonPairStrip',
    'the newest pair: a click on the newest year nudges the spread and says so',
    ['switch.season-pair-strip'],
    () => <SeasonPairSpecimen start={2026} />
  ),
  make(
    'card.pair-card',
    'card',
    'PairCard',
    'a card of a two-column compare: title, one line of facts and chips, a note, its buttons',
    ['card.kit'],
    () => (
      <PairCard
        title="Session A"
        aside="12 nights"
        line={
          <>
            <span>Jun 13</span>
            <StatusPill tone="purple">split from Session B</StatusPill>
          </>
        }
        note="with AG 2 (7-8)"
      />
    )
  ),
  make(
    'card.pair-card-attention',
    'card',
    'PairCard',
    'filled amber: it asks for something, with its buttons under a dashed rule',
    ['card.pair-card', 'card.pair-card-watch'],
    () => (
      <PairCard
        title="Session C"
        aside="5 nights"
        tone="attention"
        line={<span>Jul 2</span>}
        foot={<button type="button">Pick a match</button>}
      />
    )
  ),
  make(
    'card.pair-card-watch',
    'card',
    'PairCard',
    'amber edge only: it is linked, and asks for a look',
    ['card.pair-card-attention'],
    () => <PairCard title="Session D" aside="5 nights" tone="watch" line={<span>Jul 9</span>} />
  ),
  make(
    'card.pair-card-quiet',
    'card',
    'PairCard',
    'greyed: it asks for nothing',
    ['card.pair-card'],
    () => <PairCard title="Session E" aside="5 nights" tone="quiet" line={<span>Jul 16</span>} />
  ),
  make(
    'card.pair-card-lit',
    'card',
    'PairCard',
    'on the line under the pointer: a forest ring',
    ['card.pair-card'],
    () => <PairCard title="Session F" aside="5 nights" lit line={<span>Jul 23</span>} />
  ),
  make(
    'card.pair-card-more',
    'card',
    'PairCard',
    'more: a "…" button on its corner, seen with the pointer on the card',
    ['card.pair-card'],
    () => (
      <PairCard
        title="Session G"
        aside="5 nights"
        line={<span>Jul 30</span>}
        more={{ title: 'More', open: true, onClick: noop }}
      />
    )
  ),
  make(
    'card.pair-card-pointed',
    'card',
    'PairCard',
    'pointed: an amber ring while the pointer is on its item in the side queue',
    ['card.pair-card', 'card.queue-item'],
    () => <PairCard title="Session K" aside="5 nights" pointed line={<span>Aug 3</span>} />
  ),
  make(
    'card.pair-card-drop-open',
    'card',
    'PairCard',
    'drop open: a dashed outline while a card it may take is dragged',
    ['card.pair-card-drop-over'],
    () => <PairCard title="Session H" aside="5 nights" drop="open" line={<span>Aug 1</span>} />
  ),
  make(
    'card.pair-card-drop-over',
    'card',
    'PairCard',
    'drop over: the card a drop would land on; the dragged one is lifted (dimmed)',
    ['card.pair-card-drop-open'],
    () => (
      <>
        <PairCard title="Session I" aside="5 nights" drop="over" line={<span>Aug 1</span>} />
        <PairCard title="Session J" aside="5 nights" lifted line={<span>Aug 2</span>} />
      </>
    )
  ),
  make(
    'card.queue-panel',
    'card',
    'QueuePanel',
    'what is left to do beside its page: a count, a list, and a fold',
    ['card.queue-rail'],
    () => (
      <QueuePanel icon={ListTodo} title="To link in 2027" count={2} maxHeight={420} onFold={noop}>
        <ul>
          <QueueItem
            name="Session A"
            meta="At Camp, 2027, 5 nights"
            onName={noop}
            drag={{}}
            actions={<button type="button">Link</button>}
          >
            Likely Session A (2026), same name
          </QueueItem>
        </ul>
      </QueuePanel>
    )
  ),
  make(
    'card.queue-item',
    'card',
    'QueueItem',
    'attention has a grip; watch is dashed with a line over its name; quiet is greyed and says why it cannot be dragged',
    ['card.queue-panel'],
    () => (
      <ul>
        <QueueItem name="Session A" meta="At Camp, 2027" onName={noop} drag={{}}>
          Likely Session A (2026)
        </QueueItem>
        <QueueItem
          name="Session B"
          meta="At Camp, 2027"
          tone="watch"
          kick="Renamed, still linked"
          kickIcon={Pencil}
          onName={noop}
        >
          Keeps the link to Session C (2026)
        </QueueItem>
        <QueueItem
          name="Session D"
          meta="At Camp, 2025"
          tone="quiet"
          hint="Turn back to 2025 to drag it."
          onName={noop}
        >
          No close match
        </QueueItem>
      </ul>
    )
  ),
  make(
    'card.queue-section',
    'card',
    'QueueSection',
    'a second, quiet list under the first',
    ['card.queue-panel'],
    () => (
      <QueueSection icon={History} title="Left over from earlier seasons" note="Still unlinked.">
        Items
      </QueueSection>
    )
  ),
  make(
    'card.queue-done',
    'card',
    'QueueDone',
    'in place of the list when nothing is left',
    ['card.queue-panel'],
    () => <QueueDone>Every 2027 session is linked or marked new.</QueueDone>
  ),
  make(
    'card.queue-rail',
    'card',
    'QueueRail',
    'the panel folded to 56px: a click anywhere opens it',
    ['card.queue-panel'],
    () => (
      <QueueRail
        icon={ListTodo}
        count={2}
        label="to link"
        sub="2027"
        title="2 to link in 2027"
        maxHeight={420}
        earlier={3}
        earlierIcon={History}
        earlierTitle="3 left over from earlier seasons"
        onOpen={noop}
      >
        <QueueChip short="SA" title="Session A, 2027" onOpen={noop} />
        <QueueChip short="F2" title="Session F 2, 2027" tone="watch" onOpen={noop} />
      </QueueRail>
    )
  ),
  make(
    'chip.queue-chip',
    'chip',
    'QueueChip',
    'one item on the rail in two letters; dashed when it only needs a look',
    ['card.queue-rail'],
    () => <QueueChip short="SA" title="Session A, 2027" drag={{}} onOpen={noop} />
  ),
  make(
    'picker.match-row',
    'picker',
    'MatchRow',
    'a match to pick: how well it fits as a meter, and why in words; the first one here has the keys',
    ['picker.match-search'],
    () => (
      <>
        <MatchHead>Likely matches in 2026</MatchHead>
        <MatchRow
          title="Session A"
          detail="name 100% alike, same type, 5 nights"
          score={0.98}
          best="Best match"
          active
          onPick={noop}
        />
        <MatchRow
          title="Session B"
          detail="name 40% alike, same type, 12 nights"
          score={0.4}
          current="Current link"
          onPick={noop}
        />
      </>
    )
  ),
  make(
    'picker.match-head',
    'picker',
    'MatchHead',
    'a section of the match list',
    ['picker.match-row'],
    () => <MatchHead>Everything else in 2026</MatchHead>
  ),
  make(
    'picker.match-search',
    'picker',
    'MatchSearch',
    "a dialog's own search field, full width and 36px",
    ['picker.match-row'],
    () => <MatchSearch placeholder="Search 2026 sessions" />
  ),
  make(
    'popover.menu-row',
    'popover',
    'MenuRow',
    'a menu row with a line that explains it; a tick when it is already so',
    ['popover.item-context'],
    () => (
      <>
        <MenuRow icon={Copy} label="Mark duplicate" detail="A second copy." onClick={noop} />
        <MenuRow icon={History} label="Filed late" detail="Counts toward 2026." on onClick={noop} />
      </>
    )
  ),
  make(
    'popover.confirm-list',
    'popover',
    'ConfirmPopover',
    'items: what goes with it, one line each, in a 300px card',
    ['popover.menu-row'],
    () => <ListConfirmSpecimen />
  ),
  make(
    'field.choice-row',
    'field',
    'ChoiceRow',
    'one of a few answers that each need a line of explaining',
    [],
    () => (
      <>
        <ChoiceRow
          name="s"
          title="2026"
          detail="The winter before."
          checked
          tag="now"
          onPick={noop}
        />
        <ChoiceRow
          name="s"
          title="2027"
          detail="Where it was filed."
          checked={false}
          onPick={noop}
        />
      </>
    )
  ),
  make(
    'dialog.dialog-head',
    'dialog',
    'DialogHead',
    "a Modal's header: a serif title and a sentence on its tone's colour, which fades across the head (stop, warn, ok, note)",
    ['dialog.modal'],
    () => (
      <>
        <DialogHead
          titleId="dialog-head-stop"
          title="Needs attention"
          icon={AlertTriangle}
          tone="stop"
        >
          3 families to contact
        </DialogHead>
        <DialogHead titleId="dialog-head-warn" title="Heads Up" icon={AlertTriangle} tone="warn">
          2 things to review
        </DialogHead>
        <DialogHead titleId="dialog-head-ok" title="Ready to Run!" icon={CheckCircle2} tone="ok">
          All requests look good
        </DialogHead>
        <DialogHead titleId="dialog-head-note" title="Searching" icon={Info} tone="note">
          Finding valid bunk arrangements
        </DialogHead>
      </>
    )
  ),
  make(
    'popover.drag-tag',
    'popover',
    'DragTag',
    'follows the pointer in a drag that joins two things; green over what takes it',
    [],
    () => (
      <>
        <DragTag title="Session A">2027. Drop on the 2026 session it continues</DragTag>
        <DragTag title="Session A" over>
          Link to Session A (2026)
        </DragTag>
      </>
    )
  ),
  make(
    'drawer.slide-in-wide',
    'drawer',
    'SlideInPanel',
    'wide: 460px, with a kicker line above the title',
    ['drawer.slide-in-scrim'],
    () => <WidePanelSpecimen />
  ),
  make(
    'card.pair-frame',
    'card',
    'PairFrame',
    'several parts of one session, framed and named',
    ['card.pair-card'],
    () => (
      <PairFrame title="Session D" parts={2}>
        <PairCard title="Session D, first half" aside="6 nights" />
        <PairCard title="Session D, second half" aside="6 nights" />
      </PairFrame>
    )
  ),
  make(
    'card.pair-ghost',
    'card',
    'PairGhost',
    'the slim dashed row a line passes through',
    ['card.pair-card'],
    () => <PairGhost kind="skip" words="Session A skips 2025" />
  ),
  make(
    'button.kit-btn-icon',
    'button',
    'KIT_BTN_ICON',
    'the secondary button holding one icon: a 26px square',
    ['button.kit-btn2'],
    () =>
      createElement(
        'button',
        { type: 'button', className: KIT_BTN_ICON, 'aria-label': 'Older season' },
        createElement(ChevronLeft, { size: 16 })
      )
  ),
  make(
    'card.paper',
    'card',
    'Card',
    'surface paper: an off-white box on a white card, holding white cards of its own',
    ['card.kit'],
    () => <Card surface="paper">Card content</Card>
  ),
  make(
    'chip.pair-tag',
    'chip',
    'PairTag',
    'the word on a line between two cards; neutral for a rename',
    [],
    () => (
      <>
        <PairTag tone="neutral">renamed</PairTag> <PairTag tone="group">split</PairTag>{' '}
        <PairTag tone="skip">skips 2025</PairTag> <PairTag tone="likely">likely</PairTag>
      </>
    )
  ),
  make(
    'timeline.season-timeline',
    'timeline',
    'SeasonTimeline',
    'one row per session across seasons, the open one boxed, a gap row reads Not in <year>',
    ['timeline.grid-full'],
    () => (
      <SeasonTimeline
        currentId="b"
        currentSeason={2026}
        onOpen={noop}
        rows={[
          {
            season: 2026,
            items: [
              {
                id: 'b',
                name: 'Session B',
                detail: 'Jun 21, 3 weeks',
                chips: <StatusPill tone="ok">New</StatusPill>,
                badge: <StatusPill tone="ok">Now</StatusPill>,
                tone: 'current',
              },
            ],
          },
          {
            season: 2025,
            items: [
              {
                id: 'a',
                name: 'Session A',
                detail: 'Jun 22, 3 weeks',
                chips: null,
                tone: 'pastFull',
              },
              {
                id: 'c',
                name: 'Quest North',
                detail: 'Jul 13, 2 weeks',
                chips: null,
                badge: <StatusPill tone="amber">To link</StatusPill>,
                tone: 'flagged',
              },
            ],
          },
          { season: 2024, items: [] },
        ]}
      />
    )
  ),
  make(
    'drawer.slide-in-scrim',
    'drawer',
    'SlideInPanel',
    'scrim: a visible scrim behind the panel whose click closes it',
    ['drawer.slide-in'],
    () => <ScrimPanelSpecimen />
  ),
  make(
    'toast.undo',
    'toast',
    'showUndoToast',
    'a toast with Undo: one at a time, Undo disables on its first click',
    ['toast.toaster'],
    () => <UndoToastSpecimen />
  ),
  make(
    'card.fold-card',
    'card',
    'FoldCard',
    'folding card: title, meta, pills, figures, actions',
    [],
    () => (
      <FoldCard
        title="Emma Johnson"
        meta="Fictional household"
        figures={[
          { label: 'Awarded', value: '$1,250' },
          { label: 'Paid', value: '$500' },
        ]}
      />
    )
  ),
  make(
    'tile.figure-cards',
    'tile',
    'FigureCards',
    'grid that lays out N figure cards',
    ['card.fold-card'],
    () => (
      <FigureCards count={2}>
        <FoldCard
          title="Emma Johnson"
          shape="compact"
          figures={[{ label: 'Awarded', value: '$1,250' }]}
        />
        <FoldCard
          title="Liam Garcia"
          shape="compact"
          figures={[{ label: 'Awarded', value: '$900' }]}
        />
      </FigureCards>
    )
  ),
  make(
    'legend.swatch-legend',
    'legend',
    'SwatchLegend',
    'swatch + label legend',
    ['legend.hero-keys'],
    () => (
      <SwatchLegend
        items={[
          { swatch: 'r1', label: 'Round 1' },
          { swatch: 'r2', label: 'Round 2' },
        ]}
      />
    )
  ),
  make(
    'csv.csv-button',
    'csv',
    'CsvButton',
    'Download CSV button, optional menu',
    ['csv.copy-button'],
    () => <CsvButton onDownload={noop} />
  ),
  make(
    'csv.copy-button',
    'csv',
    'CopyButton',
    'the same small button, for tab-separated copy',
    ['csv.csv-button'],
    () => <CopyButton onCopy={noop} />
  ),
  make('cut.cut', 'cut', 'Cut', 'truncates with full text in title', [], () => (
    <Cut text="Emma Johnson and Liam Garcia share a fictional, rather long sentence for the cut." />
  )),
  make(
    'cut.cut-keep-last',
    'cut',
    'Cut',
    'keepLast: a name in a series is cut before its last letter or number',
    ['cut.cut'],
    () => (
      <div style={{ width: 150 }}>
        <Cut text="Maple Downstairs A" keepLast />
        <Cut text="Maple Downstairs B" keepLast />
      </div>
    )
  ),
  make(
    'table.sides-list',
    'table',
    'SidesList',
    'two sides compared: rows in groups, the count in each coloured heading, the sides named once over their columns',
    ['table.before-after', 'table.data-table'],
    () => (
      <SidesList sides={['In this plan', 'In CampMinder']}>
        <SidesGroup tone="amber" count={1} title="Different cabin">
          <SidesRow lead="Rowan Thornquist" sides={['Beta 1', 'Beta 2']} />
        </SidesGroup>
        <SidesGroup tone="ok" count={1} title="Only in this plan">
          <SidesRow lead="Shiloh Achterberg" sides={['Beta 3', 'no cabin']} />
        </SidesGroup>
        <SidesGroup tone="red" count={1} title="Only in CampMinder">
          <SidesRow lead="Pilar Birdsong" sides={['no cabin', 'Alpha 3']} />
        </SidesGroup>
        <SidesGroup tone="stone" count={12} title="The same in both" startsClosed>
          <SidesRow lead="Quiana Voss" sides={['Alpha 1', 'Alpha 1']} />
        </SidesGroup>
      </SidesList>
    )
  ),
  make(
    'table.sides-group',
    'table',
    'SidesGroup',
    'one kind of difference: a coloured heading with its count; the folded kind opens from anywhere on it',
    ['table.sides-list'],
    () => <SidesGroup tone="red" count={2} title="Not in scenario" aside="2 write-ins in 1 cabin" />
  ),
  make(
    'table.sides-row',
    'table',
    'SidesRow',
    'one line: who or where, then what each side has; long words wrap',
    ['table.sides-list'],
    () => <SidesRow lead="Rowan Thornquist" sides={['Beta 1', 'Beta 2']} />
  ),
  make(
    'table.before-after-row',
    'table',
    'BeforeAfterRow',
    'one figure, before and after; plain when it did not change',
    ['table.before-after'],
    () => <BeforeAfterRow label="Isolated campers" before={5} after={5} />
  ),
  make(
    'table.before-after',
    'table',
    'BeforeAfter',
    'one line a figure, before and after side by side; the arrow is its direction, the colour says better or worse',
    ['table.sides-list', 'tile.metric'],
    () => (
      <BeforeAfter title="How they compare" before="Before" after="After">
        <BeforeAfterRow
          label="All requests"
          before="63%"
          after="48%"
          change={{ moved: 'down', verdict: 'worse' }}
          detail="37 of 59 before, 31 of 64 campers after"
        />
        <BeforeAfterRow
          label="Families to call"
          before={5}
          after={4}
          change={{ moved: 'down', verdict: 'better' }}
          alarm={{ before: true, after: true }}
        />
        <BeforeAfterRow
          label="Campers placed"
          before={106}
          after={102}
          change={{ moved: 'down', verdict: 'worse' }}
        />
      </BeforeAfter>
    )
  ),
  make('table.data-table', 'table', 'DataTable', "the app's table", [], () => (
    <DataTable
      rows={PEOPLE}
      columns={COLUMNS}
      rowKey={(r) => `${r.first}-${r.last}`}
      csvFilename="specimen"
    />
  )),
  make(
    'note.definition-notes',
    'note',
    'DefinitionNotes',
    'numbered footnotes',
    ['note.def-ref'],
    () => (
      <DefinitionNotes
        notes={[
          { n: 1, text: 'Awarded: the amount decided.' },
          { n: 2, text: 'Paid: the amount posted.' },
        ]}
      />
    )
  ),
  make(
    'note.def-ref',
    'note',
    'DefRef',
    'superscript footnote mark',
    ['note.definition-notes'],
    () => <DefRef n={1} />
  ),
  make(
    'editor.editor-form',
    'editor',
    'EditorForm',
    'editor card with title/side/actions',
    ['editor.editor-grid'],
    () => (
      <EditorForm title="Liam Garcia">
        <EditorField label="School">Hillcrest High</EditorField>
      </EditorForm>
    )
  ),
  make(
    'editor.editor-grid',
    'editor',
    'EditorGrid',
    '2/4/payer column editor grid',
    ['editor.editor-form'],
    () => (
      <EditorGrid columns={4}>
        <EditorField label="School">Hillcrest High</EditorField>
        <EditorField label="Grade">5</EditorField>
      </EditorGrid>
    )
  ),
  make(
    'field.number-box',
    'field',
    'NumberBox',
    'a number in a dense row of boxes: 26px, right-aligned, commas at rest',
    ['field.editor-field'],
    () => <NumberBox label="Session 2 Fee" kind="dollars" value={4000} onChange={noop} />
  ),
  make(
    'field.number-box-filled',
    'field',
    'NumberBox',
    'the same box holding a value the page filled in from another box',
    ['field.number-box'],
    () => <NumberBox label="Session 2a Fee" kind="dollars" value={4000} onChange={noop} filled />
  ),
  make('field.editor-field', 'field', 'EditorField', 'labelled editor field', [], () => (
    <EditorGrid columns={2}>
      <EditorField label="School">Hillcrest High</EditorField>
    </EditorGrid>
  )),
  make('checkbox.editor-check', 'checkbox', 'EditorCheck', 'editor checkbox row', [], () => (
    <EditorGrid columns={2}>
      <EditorCheck id="seed-check" label="Returning" checked={false} onChange={noop}>
        Returning camper
      </EditorCheck>
    </EditorGrid>
  )),
  make(
    'editor.editor-actions',
    'editor',
    'EditorActions',
    'editor footer actions with reason',
    [],
    () => (
      <EditorActions reason="Fictional reason">
        <button type="button">Save</button>
      </EditorActions>
    )
  ),
  make('note.does', 'note', 'Does', 'callout under a group heading', ['note.effects'], () => (
    <Does lines={['Emma Johnson moves up', 'Liam Garcia stays']} />
  )),
  make(
    'note.effects',
    'note',
    'Effects',
    'effect list: ok, hand, warn, info',
    ['note.does'],
    () => (
      <Effects
        items={[
          { sym: 'ok', text: 'Posted' },
          { sym: 'hand', text: 'Left for a person' },
          { sym: 'warn', text: 'Needs a look' },
          { sym: 'info', text: 'A plain fact' },
        ]}
      />
    )
  ),
  make(
    'popover.floating-queue-badge',
    'popover',
    'FloatingQueueBadge',
    'floating queue badge and panel',
    [],
    () => (
      <FloatingQueueBadge
        items={PEOPLE}
        sortKey={(p) => [p.last, p.first]}
        matches={(p, typed) => matchesSearch([p.first, p.last], typed)}
        renderList={(visible) => (
          <ul>
            {visible.map((p) => (
              <li key={`${p.first}-${p.last}`}>
                {p.first} {p.last}
              </li>
            ))}
          </ul>
        )}
        label="Unplaced"
        noun="families"
        cardSelector="[data-family-card]"
        emptyState={<p>Everyone has a cabin.</p>}
        isExpanded={false}
        onToggle={noop}
        onClose={noop}
      />
    )
  ),
  make(
    'table.fold-toggle',
    'table',
    'FoldToggle',
    'fold line caret + bold label',
    ['table.fold-panel'],
    () => (
      <FoldToggle open={false} onToggle={noop}>
        Emma Johnson
      </FoldToggle>
    )
  ),
  make(
    'table.fold-panel',
    'table',
    'FoldPanel',
    "fold line's detail row",
    ['table.fold-toggle'],
    () => (
      <table>
        <tbody>
          <FoldPanel span={3}>Fictional detail</FoldPanel>
        </tbody>
      </table>
    )
  ),
  make(
    'chart.count-bar',
    'chart',
    'CountBar',
    'how far along a pile is: one bar, its counts in words under it, one more beside them',
    ['chart.share-bar', 'hero.hero-bar'],
    () => (
      <CountBar
        parts={[
          { key: 'done', count: 116, label: 'matched', tone: 'done' },
          { key: 'ask', count: 9, label: 'spelled several ways', tone: 'ask' },
          { key: 'open', count: 2, label: 'spelled one way', tone: 'open' },
        ]}
        aside={<span>3 not on the map yet</span>}
      />
    )
  ),
  make('hero.hero-bar', 'hero', 'HeroBar', 'segmented hero bar', ['hero.hero-card'], () => (
    <HeroBar segments={SEGMENTS} />
  )),
  make(
    'legend.hero-keys',
    'legend',
    'HeroKeys',
    "the hero bar's legend",
    ['legend.swatch-legend'],
    () => <HeroKeys segments={SEGMENTS} />
  ),
  make('hero.hero-card', 'hero', 'HeroCard', 'hero card with figure', ['hero.hero-bar'], () => (
    <HeroCard
      title="Emma Johnson"
      description="Fictional household"
      figure="3"
      figureLabel="helped"
    >
      <HeroBar segments={SEGMENTS} />
    </HeroCard>
  )),
  make('dialog.modal', 'dialog', 'Modal', 'the kit dialog', [], () => <ModalSpecimen />),
  make(
    'dialog.modal-body',
    'dialog',
    'ModalBody',
    'the part of a Modal that scrolls, around everything but the buttons a body draws itself',
    ['dialog.modal'],
    () => (
      <ModalBody>
        <p>A note as long as it likes</p>
      </ModalBody>
    )
  ),
  make('type.money', 'type', 'Money', 'money figure', ['type.money-compact'], () => (
    <Money value={1250} />
  )),
  make('type.money-compact', 'type', 'MoneyCompact', 'compact money figure', ['type.money'], () => (
    <MoneyCompact value={125000} />
  )),
  make('chip.name-chips', 'chip', 'NameChips', 'fitted name chips', ['chip.name-with-chip'], () => (
    <NameChips
      chips={[
        { key: 'emma', label: 'Emma Johnson', title: 'Emma Johnson' },
        { key: 'liam', label: 'Liam Garcia', title: 'Liam Garcia' },
      ]}
      total={3}
    />
  )),
  make(
    'chip.name-with-chip',
    'chip',
    'NameWithChip',
    'name with trailing chip',
    ['chip.name-chips'],
    () => <NameWithChip name="Olivia Chen" chip={<IdChip id={1000002} />} />
  ),
  make(
    'page-head.page-head',
    'page-head',
    'PageHead',
    'page band + tabs head',
    ['page-head.section-head'],
    () => <PageHead band="Fictional band" />
  ),
  make('table.pagination', 'table', 'Pagination', 'pager with page-size select', [], () => (
    <Pagination
      page={1}
      perPage={25}
      total={60}
      perPageOptions={[25, 50]}
      onPageChange={noop}
      onPerPageChange={noop}
    />
  )),
  make(
    'picker.picker',
    'picker',
    'Picker',
    'the kit select',
    ['picker.picker-multi', 'page-head.title-switcher'],
    () => <Picker label="Session" value="a" options={OPTIONS} onChange={noop} />
  ),
  make('picker.picker-multi', 'picker', 'PickerMulti', 'multi select', ['picker.picker'], () => (
    <PickerMulti
      label="Sessions"
      values={['a']}
      options={OPTIONS}
      noun="sessions"
      none="No sessions"
      onChange={noop}
    />
  )),
  make('chip.status-pill', 'chip', 'StatusPill', 'toned status pill', ['chip.session-chip'], () => (
    <StatusPill tone="ok">Enrolled</StatusPill>
  )),
  make('chip.cancel-mark', 'chip', 'CancelMark', 'cancelled glyph', [], () => (
    <CancelMark title="Cancelled" />
  )),
  make('chip.id-chip', 'chip', 'IdChip', 'numeric id chip', [], () => <IdChip id={1000001} />),
  make('chip.reg-status-mark', 'chip', 'RegStatusMark', 'registration status glyph', [], () => (
    <RegStatusMark status="enrolled" title="Enrolled" />
  )),
  make('chip.retired-mark', 'chip', 'RetiredMark', 'retired marker', [], () => (
    <RetiredMark retiredAt="2025-01-15" />
  )),
  make('button.row-action', 'button', 'RowAction', 'table row action button', [], () => (
    <RowAction label="Open" onClick={noop} />
  )),
  make(
    'page-head.section-head',
    'page-head',
    'SectionHead',
    'section heading row',
    ['page-head.page-head'],
    () => <SectionHead title="Households" note={<DefRef n={1} />} description="Fictional summary" />
  ),
  make('switch.segmented', 'switch', 'Segmented', 'segmented switch', [], () => (
    <Segmented label="Show" value="a" options={OPTIONS} onChange={noop} />
  )),
  make('chip.session-chip', 'chip', 'SessionChip', 'session chip', ['chip.status-pill'], () => (
    <SessionChip title="Session 2">Session 2</SessionChip>
  )),
  make(
    'table.sortable-column-header',
    'table',
    'SortableColumnHeader',
    'sortable header',
    [],
    () => (
      <table>
        <thead>
          <tr>
            <SortableColumnHeader label="Family" direction={null} onSort={noop} />
          </tr>
        </thead>
      </table>
    )
  ),
  make(
    'page-head.title-switcher',
    'page-head',
    'TitleSwitcher',
    'page title that is the switcher',
    ['picker.picker'],
    () => (
      <PageBand
        variant="board"
        icon={Tent}
        title={
          <TitleSwitcher
            label="Session 1"
            value="a"
            options={OPTIONS.slice(0, 2)}
            onChange={noop}
          />
        }
      />
    )
  ),
  make('toolbar.toolbar', 'toolbar', 'Toolbar', 'one-row toolbar', [], () => (
    <Toolbar
      left={<Picker label="Session" value="a" options={OPTIONS} onChange={noop} />}
      right={<CsvButton onDownload={noop} />}
    />
  )),
  make(
    'toolbar.toolbar-label',
    'toolbar',
    'ToolbarLabel',
    'labelled toolbar control',
    ['toolbar.toolbar'],
    () => (
      <ToolbarLabel text="Session">
        <Picker label="Session" value="a" options={OPTIONS} onChange={noop} />
      </ToolbarLabel>
    )
  ),
  make(
    'chip.filter-chip',
    'chip',
    'FilterChip',
    'clearable filter chip',
    ['chip.status-pill'],
    () => (
      <FilterChip title="Grade 5 only" onClear={noop}>
        Grade 5
      </FilterChip>
    )
  ),
  make(
    'state.waiting-line',
    'state',
    'WaitingLine',
    'beside an enrolled count set against last year, while sign-ups wait for approval',
    ['chip.freshness'],
    () => <WaitingLine count={140} />
  ),
  make(
    'state.waiting-scope',
    'state',
    'WaitingScope',
    'the block whose enrolled changes turn grey while its WaitingLine shows; no look of its own',
    ['state.waiting-line'],
    () => (
      <WaitingScope on>
        <WaitingLine count={140} />
      </WaitingScope>
    )
  ),
  make('popover.tooltip', 'popover', 'Tooltip', 'the kit tooltip', [], () => (
    <Tooltip content="Fictional tip">
      <span>Hover me</span>
    </Tooltip>
  )),
]

export const captured: readonly KitFamily[] = []
