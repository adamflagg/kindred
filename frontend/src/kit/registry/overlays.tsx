import { createElement, useState, type ReactNode } from 'react'

import { AsideDrawer } from '../AsideDrawer'
import { askConfirm } from '../confirm'
import { ConfirmPopover } from '../ConfirmPopover'
import { ConfirmWindow } from '../ConfirmWindow'
import { CursorCard } from '../CursorCard'
import { DialogFrame, type DialogFrameVariant } from '../DialogFrame'
import { DarkTipCard, HelpMarkTip, HoverTip, TipCard } from '../HoverTip'
import { MenuPanel, type MenuPanelVariant } from '../MenuPanel'
import {
  menuDividerClass,
  menuItemClass,
  type MenuDividerVariant,
  type MenuItemVariant,
} from '../menuStyles'
import { PopoverCard, type PopoverCardVariant } from '../PopoverCard'
import { PullTabDrawer } from '../PullTabDrawer'
import { SideSheet, SideSheetTitle } from '../SideSheet'
import { SlideInPanel } from '../SlideInPanel'
import { SlideOverFrame } from '../SlideOverFrame'
import { SlideOverPanel } from '../SlideOverPanel'
import { SwapDialog } from '../SwapDialog'
import { toast } from '../toast'
import { KitToaster } from '../Toaster'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Captured, provisional (C1): overlay frames. Specimens pass no className and use fictional data; fixed
// frames render inside a relative, clipped box (the gallery cell's transform keeps `fixed` inside it).

const COMPONENTS = 'frontend/src/components'
const LAYOUTS = 'frontend/src/layouts'
const PAGES = 'frontend/src/pages'

function box(children: ReactNode): ReactNode {
  return <div style={{ position: 'relative', height: 256, overflow: 'hidden' }}>{children}</div>
}

// ConfirmPopover and CursorCard portal to the body, outside the gallery cell's `.dark` wrapper, and the
// popover takes focus and traps Tab on mount. So both open on click, like the seed's dialog specimen.
function OpenOnClick({ render }: { render: (close: () => void) => ReactNode }) {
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
      {open ? render(() => setOpen(false)) : null}
    </>
  )
}

function frame(
  variant: DialogFrameVariant,
  origin: string[],
  nearest: string[],
  note: string,
  extra: Partial<React.ComponentProps<typeof DialogFrame>> = {}
): KitEntry {
  return {
    id: `dialog.frame-${variant}`,
    family: 'dialog',
    export: 'DialogFrame',
    variant,
    status: 'provisional',
    origin,
    nearest,
    note,
    specimen: () =>
      box(
        <DialogFrame variant={variant} onScrimClick={() => {}} {...extra}>
          <p>Emma Johnson</p>
        </DialogFrame>
      ),
  }
}

function card(
  variant: PopoverCardVariant,
  origin: string[],
  nearest: string[],
  note: string
): KitEntry {
  return {
    id: `popover.card-${variant}`,
    family: 'popover',
    export: 'PopoverCard',
    variant,
    status: 'provisional',
    origin,
    nearest,
    note,
    specimen: () =>
      box(
        <PopoverCard variant={variant} style={{ top: 8, left: 8 }}>
          <p>Emma Johnson</p>
        </PopoverCard>
      ),
  }
}

function menu(
  variant: MenuPanelVariant,
  origin: string[],
  nearest: string[],
  note: string
): KitEntry {
  return {
    id: `popover.menu-${variant}`,
    family: 'popover',
    export: 'MenuPanel',
    variant,
    status: 'provisional',
    origin,
    nearest,
    note,
    specimen: () =>
      box(
        <MenuPanel variant={variant}>
          <p>Emma Johnson</p>
        </MenuPanel>
      ),
  }
}

const ITEM_ORIGIN: Record<MenuItemVariant, string[]> = {
  account: [`${LAYOUTS}/AppLayout.tsx`],
  'account-muted': [`${LAYOUTS}/AppLayout.tsx`],
  'account-danger': [`${LAYOUTS}/AppLayout.tsx`],
  program: [`${LAYOUTS}/AppLayout.tsx`],
  'view-as': [`${COMPONENTS}/ViewAsSwitcher.tsx`],
  'view-as-heading': [`${COMPONENTS}/ViewAsSwitcher.tsx`],
  context: [`${COMPONENTS}/CamperCard.tsx`],
  'context-warn': [`${COMPONENTS}/CamperCard.tsx`],
  'context-split': [`${COMPONENTS}/CamperCard.tsx`],
  'graph-export': [`${COMPONENTS}/graph/GraphControls.tsx`],
  'graph-option': [`${COMPONENTS}/graph/GraphDisplayMenu.tsx`],
  'map-writein': [`${COMPONENTS}/weekend/MapUnitPopover.tsx`],
  'map-family': [`${COMPONENTS}/weekend/MapUnitPopover.tsx`],
}

const ITEM_NEAREST: Record<MenuItemVariant, MenuItemVariant[]> = {
  account: ['account-muted', 'program'],
  'account-muted': ['account'],
  'account-danger': ['account'],
  program: ['account'],
  'view-as': ['context'],
  'view-as-heading': ['view-as'],
  context: ['context-warn', 'view-as'],
  'context-warn': ['context'],
  'context-split': ['context'],
  'graph-export': ['graph-option'],
  'graph-option': ['graph-export'],
  'map-writein': ['map-family'],
  'map-family': ['map-writein'],
}

function item(variant: MenuItemVariant): KitEntry {
  return {
    id: `popover.item-${variant}`,
    family: 'popover',
    export: 'menuItemClass',
    variant,
    status: 'provisional',
    origin: ITEM_ORIGIN[variant],
    nearest: ITEM_NEAREST[variant].map((v) => `popover.item-${v}`),
    note: 'menu row classes',
    specimen: () =>
      createElement(
        'div',
        { style: { width: 240 } },
        createElement(
          'button',
          { className: menuItemClass(variant), type: 'button' },
          'Emma Johnson'
        )
      ),
  }
}

const DIVIDER_ORIGIN: Record<MenuDividerVariant, string[]> = {
  nav: [`${LAYOUTS}/AppLayout.tsx`],
  context: [`${COMPONENTS}/CamperCard.tsx`],
  'view-as': [`${COMPONENTS}/ViewAsSwitcher.tsx`],
  'view-as-fixed': [`${COMPONENTS}/ViewAsSwitcher.tsx`],
}

function divider(variant: MenuDividerVariant): KitEntry {
  const all: MenuDividerVariant[] = ['nav', 'context', 'view-as', 'view-as-fixed']
  return {
    id: `popover.divider-${variant}`,
    family: 'popover',
    export: 'menuDividerClass',
    variant,
    status: 'provisional',
    origin: DIVIDER_ORIGIN[variant],
    nearest: all.filter((v) => v !== variant).map((v) => `popover.divider-${v}`),
    note: 'menu rule',
    specimen: () =>
      createElement(
        'div',
        { style: { width: 240 } },
        createElement('div', { className: menuDividerClass(variant) })
      ),
  }
}

export const entries: KitEntry[] = [
  frame(
    'drilldown',
    [`${COMPONENTS}/metrics/DrillDownModal.tsx`],
    ['dialog.modal', 'dialog.frame-trace'],
    'widest card (max-w-7xl), z-[1100], no blur'
  ),
  frame(
    'upload',
    [`${COMPONENTS}/BunkRequestsUpload.tsx`],
    ['dialog.frame-clear'],
    'card-lodge, blurred scrim, scrolls at 90vh'
  ),
  frame(
    'clear',
    [`${COMPONENTS}/session/ClearAssignmentsDialog.tsx`],
    ['dialog.frame-upload'],
    'as upload but shadow-lodge-lg, no scroll'
  ),
  frame(
    'conflict',
    [`${COMPONENTS}/RepeatedRequestDialog.tsx`],
    ['dialog.frame-bulk'],
    'bg-background card, z-[100]'
  ),
  frame(
    'reprocess',
    [`${COMPONENTS}/pipeline-debug/sidebar/RequestContext.tsx`],
    ['dialog.frame-conflict'],
    'small (max-w-sm) card, 40% scrim'
  ),
  frame(
    'trace',
    [`${COMPONENTS}/pipeline-debug/NewTraceModal.tsx`],
    ['dialog.frame-drilldown'],
    'card-lodge column, 80vh'
  ),
  frame(
    'swap',
    ['frontend/src/kit/SwapDialog.tsx'],
    ['dialog.frame-bulk'],
    'layered scrim, rounded-2xl, z-[70]',
    { role: 'dialog', 'aria-modal': true }
  ),
  frame(
    'bulk',
    [`${COMPONENTS}/RequestReviewPanel.tsx`],
    ['dialog.frame-swap'],
    'layered scrim, max-w-sm',
    { role: 'dialog', 'aria-modal': true }
  ),
  frame(
    'progress',
    [`${COMPONENTS}/SolverProgressModal.tsx`],
    ['dialog.frame-swap'],
    'border-2, animate-in, z-[9999]'
  ),
  frame(
    'social-graph',
    [`${COMPONENTS}/BunkSocialGraphModal.tsx`],
    ['dialog.modal'],
    'near-full-screen workspace, Activity-kept',
    { open: true }
  ),
  {
    ...frame(
      'grown',
      [`${COMPONENTS}/SocialNetworkGraph.tsx`],
      ['dialog.frame-social-graph'],
      'a card on the page that grows into a window and back, holding the same drawing',
      { open: true }
    ),
    status: 'final',
  },
  card(
    'note',
    [`${COMPONENTS}/notes/SubjectNotePopover.tsx`],
    ['popover.card-holders'],
    'frameless shell, editor draws the card'
  ),
  card(
    'holders',
    [`${COMPONENTS}/admin/users/HoldersPopover.tsx`],
    ['popover.card-friend-group'],
    'rounded-[10px], p-1.5 list card'
  ),
  card(
    'friend-group',
    [`${PAGES}/ScenarioComparisonPage.tsx`],
    ['popover.card-holders'],
    'border/60, pointer-events-none'
  ),
  card(
    'map',
    [`${COMPONENTS}/weekend/MapUnitPopover.tsx`],
    ['popover.card-holders'],
    'border-2 in the area hue'
  ),
  card(
    'context-menu',
    [`${COMPONENTS}/CamperCard.tsx`],
    ['popover.menu-context-submenu'],
    'card-lodge at the cursor'
  ),
  card(
    'optimize-menu',
    [`${COMPONENTS}/OptimizeBunksButton.tsx`],
    ['popover.card-context-menu'],
    'border-2 card, animate-in'
  ),
  menu('nav-left', [`${LAYOUTS}/AppLayout.tsx`], ['popover.menu-nav-right'], 'w-52, left edge'),
  menu('nav-right', [`${LAYOUTS}/AppLayout.tsx`], ['popover.menu-nav-left'], 'w-64, right edge'),
  menu(
    'view-as',
    [`${COMPONENTS}/ViewAsSwitcher.tsx`],
    ['popover.menu-nav-right'],
    'w-72 column, capped height'
  ),
  menu(
    'view-as-low',
    [`${COMPONENTS}/ViewAsSwitcher.tsx`],
    ['popover.menu-view-as'],
    'mt-[4.6rem]'
  ),
  menu(
    'graph-display',
    [`${COMPONENTS}/graph/GraphDisplayMenu.tsx`],
    ['popover.menu-graph-export'],
    'shadow-lodge-md, p-2'
  ),
  menu(
    'graph-export',
    [`${COMPONENTS}/graph/GraphControls.tsx`],
    ['popover.menu-graph-display'],
    'w-44, no padding'
  ),
  menu(
    'graph-filter',
    [`${COMPONENTS}/graph/filter/GraphFilterPopover.tsx`],
    ['popover.menu-graph-display'],
    'bg-background, w-80'
  ),
  menu(
    'csv-pipeline',
    [`${COMPONENTS}/CsvPipelineIndicator.tsx`],
    ['popover.menu-graph-filter'],
    "the app's card, w-72"
  ),
  menu(
    'scenario',
    [`${COMPONENTS}/camperships/season/scenarios/ScenarioPopover.tsx`],
    ['popover.menu-graph-filter'],
    'Camperships card, align prop'
  ),
  menu(
    'scenario-editor',
    [`${COMPONENTS}/camperships/season/scenarios/ScenarioPopover.tsx`],
    ['popover.menu-scenario'],
    'float only, editor draws the card'
  ),
  menu(
    'context-submenu',
    [`${COMPONENTS}/CamperCard.tsx`],
    ['popover.card-context-menu'],
    'flies out beside its row; align right = to the left of it'
  ),
  menu(
    'solver-columns',
    [`${PAGES}/summer/SolverDebugPage/SolverFiltersBar.tsx`],
    ['popover.menu-csv-pipeline'],
    'gray palette, bg-white with no dark partner, 6px drop'
  ),
  menu(
    'hub-tip',
    [`${COMPONENTS}/LockGroupsHub.tsx`],
    ['popover.menu-nav-left'],
    'card-lodge opening upward (bottom-full), fade-in'
  ),
  ...(
    [
      'account',
      'account-muted',
      'account-danger',
      'program',
      'view-as',
      'view-as-heading',
      'context',
      'context-warn',
      'context-split',
      'graph-export',
      'graph-option',
      'map-writein',
      'map-family',
    ] as const
  ).map(item),
  ...(['nav', 'context', 'view-as', 'view-as-fixed'] as const).map(divider),
  {
    id: 'popover.confirm',
    family: 'popover',
    export: 'ConfirmPopover',
    status: 'provisional',
    origin: [`${COMPONENTS}/ConfirmActionPopover.tsx`],
    nearest: ['dialog.frame-bulk', 'dialog.confirm'],
    note: 'anchored approve/decline confirm',
    specimen: () => (
      <OpenOnClick
        render={(close) => (
          <ConfirmPopover
            isOpen
            anchorRect={{ top: 8, left: 8, width: 40, height: 24 }}
            message="Approve this request?"
            confirmLabel="Approve"
            tone="approve"
            onConfirm={close}
            onCancel={close}
          />
        )}
      />
    ),
  },
  {
    id: 'dialog.swap',
    family: 'dialog',
    export: 'SwapDialog',
    status: 'final',
    origin: [`${COMPONENTS}/BunkSwapModal.tsx`, `${COMPONENTS}/weekend/SpaceSwapModal.tsx`],
    nearest: ['dialog.frame-swap'],
    note: 'pick the one space another trades places with',
    specimen: () =>
      box(
        <SwapDialog
          sourceName="Cabin 1"
          choices={[
            { id: '2', name: 'Cabin 2', headcount: '2 families' },
            { id: '3', name: 'Cabin 3', headcount: 'empty' },
          ]}
          emptyText="Nowhere to swap with"
          onCancel={() => {}}
          onConfirm={() => {}}
        />
      ),
  },
  {
    id: 'dialog.confirm',
    family: 'dialog',
    export: 'ConfirmWindow',
    status: 'final',
    origin: ['frontend/src/App.tsx'],
    nearest: ['popover.confirm'],
    note: 'what askConfirm asks in, one question at a time; the button says what it does',
    specimen: () => (
      <>
        <button
          type="button"
          onClick={() =>
            void askConfirm({
              title: 'Delete “Bug Squad”?',
              message: 'This will remove all 4 campers from the group.',
              confirmLabel: 'Delete Group',
              danger: true,
            })
          }
        >
          Ask
        </button>
        <ConfirmWindow />
      </>
    ),
  },
  {
    id: 'toast.toaster',
    family: 'toast',
    export: 'KitToaster',
    status: 'provisional',
    origin: ['frontend/src/App.tsx'],
    nearest: [],
    note: 'toast-lodge, left rule per type',
    specimen: () => (
      <>
        <KitToaster />
        <button type="button" onClick={() => toast.success('Saved Emma Johnson')}>
          Show toast
        </button>
      </>
    ),
  },
  {
    id: 'toast.fn',
    family: 'toast',
    export: 'toast',
    status: 'provisional',
    origin: [`${COMPONENTS}/FeedbackModal.tsx`],
    nearest: ['toast.toaster'],
    note: 'the toast function, re-exported as both `toast` and `default` (one entry: same function)',
    specimen: () => (
      <button type="button" onClick={() => toast('Hello Liam Garcia')}>
        Toast
      </button>
    ),
  },
  {
    id: 'popover.cursor-card',
    family: 'popover',
    export: 'CursorCard',
    status: 'provisional',
    origin: [`${COMPONENTS}/metrics/WaitlistTooltip.tsx`],
    nearest: ['popover.card-friend-group', 'popover.tooltip', 'chart.tooltip-card-cursor'],
    note: "follows the cursor, own clamp; draws chart.tooltip-card-cursor's look. BunkCellTooltip keeps plan 11's ChartTooltipCard (INDEX §5)",
    specimen: () => (
      <OpenOnClick
        render={() => (
          <CursorCard isVisible position={{ x: 40, y: 40 }} cursorGap={10}>
            <p>Emma Johnson</p>
          </CursorCard>
        )}
      />
    ),
  },
  {
    id: 'popover.hover-tip',
    family: 'popover',
    export: 'HoverTip',
    status: 'provisional',
    origin: [`${COMPONENTS}/admin/ConfigInputs.tsx`, `${COMPONENTS}/admin/SectionCard.tsx`],
    nearest: ['popover.tooltip'],
    note: 'mouse-only, always mounted',
    specimen: () => (
      <HoverTip content={<TipCard>Emma Johnson</TipCard>}>
        <span>Hover me</span>
      </HoverTip>
    ),
  },
  {
    id: 'popover.help-mark-tip',
    family: 'popover',
    export: 'HelpMarkTip',
    status: 'provisional',
    origin: [`${COMPONENTS}/admin/ConfigInputs.tsx`, `${COMPONENTS}/admin/SectionCard.tsx`],
    nearest: ['popover.hover-tip'],
    note: '"?" circle trigger, w-80',
    specimen: () => (
      <HelpMarkTip
        content={<DarkTipCard title="Linear Scale" body="Liam Garcia" footer="Olivia Chen" />}
      />
    ),
  },
  {
    id: 'popover.tip-card',
    family: 'popover',
    export: 'TipCard',
    status: 'provisional',
    origin: [`${COMPONENTS}/admin/SectionCard.tsx`],
    nearest: ['popover.cursor-card'],
    note: 'light card for HoverTip',
    specimen: () => <TipCard>Emma Johnson</TipCard>,
  },
  {
    id: 'popover.dark-tip-card',
    family: 'popover',
    export: 'DarkTipCard',
    status: 'provisional',
    origin: [`${COMPONENTS}/admin/ConfigInputs.tsx`],
    nearest: ['popover.tip-card'],
    note: 'inverted stone card',
    specimen: () => <DarkTipCard title="Linear Scale" body="Liam Garcia" footer="Olivia Chen" />,
  },
  {
    id: 'drawer.slide-in',
    family: 'drawer',
    export: 'SlideInPanel',
    status: 'provisional',
    origin: [
      `${COMPONENTS}/weekend/FamilyDetailsPanel.tsx`,
      `${COMPONENTS}/admin/users/UserDrawer.tsx`,
    ],
    nearest: ['drawer.slide-over-content'],
    note: '26rem, forest header built in',
    specimen: () =>
      box(
        <SlideInPanel
          identity="emma"
          title="Emma Johnson"
          subtitle="Cabin 1"
          ariaLabel="Details"
          onClose={() => {}}
        >
          <p>Liam Garcia</p>
        </SlideInPanel>
      ),
  },
  ...(
    [
      ['center', 'loading state'],
      ['padded', 'message state'],
      ['content', '28rem, bottom follows action bar'],
    ] as const
  ).map(([layout, note]): KitEntry => ({
    id: `drawer.slide-over-${layout}`,
    family: 'drawer',
    export: 'SlideOverFrame',
    variant: layout,
    status: 'provisional',
    origin: [`${COMPONENTS}/CamperDetailsPanel.tsx`],
    nearest: layout === 'content' ? ['drawer.slide-in'] : ['drawer.slide-over-content'],
    note,
    specimen: () =>
      box(
        <SlideOverFrame
          layout={layout}
          entering
          bottomClassName="bottom-0"
          onClose={() => {}}
          onAnimationEnd={() => {}}
        >
          <p>Olivia Chen</p>
        </SlideOverFrame>
      ),
  })),
  {
    id: 'drawer.slide-over-panel',
    family: 'drawer',
    export: 'SlideOverPanel',
    status: 'final',
    origin: [`${COMPONENTS}/weekend/GuestDetailsPanel.tsx`],
    nearest: ['drawer.slide-over-content', 'drawer.slide-in'],
    note: 'the slide-over with its close handling: head and foot stay put, sections scroll',
    specimen: () =>
      box(
        <SlideOverPanel
          identity="a"
          testId="specimen-slide-over"
          onClose={() => {}}
          head={() => <p>Head</p>}
          strip={null}
          foot={() => <p>Foot</p>}
        >
          <p>Olivia Chen</p>
        </SlideOverPanel>
      ),
  },
  {
    id: 'drawer.side-sheet',
    family: 'drawer',
    export: 'SideSheet',
    status: 'provisional',
    origin: [`${COMPONENTS}/admin/lodging/LodgingAreasDrawer.tsx`],
    nearest: ['drawer.slide-in'],
    note: 'Headless Dialog, max-w-md',
    specimen: () => (
      <OpenOnClick
        render={(close) => (
          <SideSheet open onClose={close}>
            <SideSheetTitle>Areas</SideSheetTitle>
          </SideSheet>
        )}
      />
    ),
  },
  {
    id: 'drawer.side-sheet-title',
    family: 'drawer',
    export: 'SideSheetTitle',
    status: 'provisional',
    origin: [`${COMPONENTS}/admin/lodging/LodgingAreasDrawer.tsx`],
    nearest: [],
    note: 'serif bold title',
    specimen: () => (
      <OpenOnClick
        render={(close) => (
          <SideSheet open onClose={close}>
            <SideSheetTitle>Areas</SideSheetTitle>
          </SideSheet>
        )}
      />
    ),
  },
  {
    id: 'drawer.aside',
    family: 'drawer',
    export: 'AsideDrawer',
    status: 'provisional',
    origin: [`${PAGES}/summer/SolverDebugPage/DrillDownDrawer.tsx`],
    nearest: ['drawer.side-sheet'],
    note: '600px, under the top bar, gray palette',
    specimen: () =>
      box(
        <AsideDrawer titleId="aside-specimen-title" onClose={() => {}}>
          <h3 id="aside-specimen-title">Emma Johnson</h3>
        </AsideDrawer>
      ),
  },
  {
    id: 'drawer.pull-tab',
    family: 'drawer',
    export: 'PullTabDrawer',
    status: 'provisional',
    origin: [`${COMPONENTS}/admin/ScaleGuideSidebar.tsx`],
    nearest: ['drawer.aside'],
    note: 'amber pull tab, glass panel',
    specimen: () =>
      box(
        <PullTabDrawer
          isOpen
          onToggle={() => {}}
          onClose={() => {}}
          toggleAriaLabel="Toggle scale guide"
          tabLabel="Scales"
          title="Scale Reference"
          subtitle="Bunk Optimizer Settings"
          footer="Hover icons for details"
        >
          <p>Riley Sam</p>
        </PullTabDrawer>
      ),
  },
]

export const captured: readonly KitFamily[] = ['dialog', 'popover', 'toast', 'drawer']
