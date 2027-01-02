import { AlertTriangle, Loader2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { Card } from './CardSurface'
import { KIT_BODY, KIT_SMALL } from './tokens'

/**
 * Loading, empty and failed (kit `state` family). Owner ruling 2026-12-23: each is ONE look, large and centred, in
 * every module; the page brings its own icon, words and button. A one-line note inside a card is a `StateLine`.
 */

export type SpinnerSize = '3' | '3.5' | '4' | '5' | '6' | '7' | '8' | '10' | '12'
const SPINNER_SIZE: Readonly<Record<SpinnerSize, string>> = {
  '3': 'h-3 w-3',
  '3.5': 'h-3.5 w-3.5',
  '4': 'h-4 w-4',
  '5': 'h-5 w-5',
  '6': 'h-6 w-6',
  '7': 'h-7 w-7',
  '8': 'h-8 w-8',
  '10': 'h-10 w-10',
  '12': 'h-12 w-12',
}

function join(...parts: Array<string | undefined | false>): string {
  return parts.filter(Boolean).join(' ')
}

/**
 * The one turning mark. `inherit` takes the colour of the words beside it (a button's label), `primary` stands on its
 * own. `className` is placement only ('mr-2', 'relative').
 */
export function Spinner({
  size,
  tone = 'inherit',
  className,
}: {
  size: SpinnerSize
  tone?: 'inherit' | 'primary'
  className?: string | undefined
}) {
  return (
    <Loader2
      className={join(
        tone === 'primary' && 'text-primary',
        SPINNER_SIZE[size],
        'animate-spin',
        className
      )}
    />
  )
}

/** Every region state is centred both ways, so a caller that gives it a height keeps it in the middle. */
const CENTRED = 'flex flex-col items-center justify-center text-center'

/**
 * A region that is loading: a large mark with the words (`children`, optional) under it. `cover` lays it over what is
 * still on the page (a graph being laid out) instead of standing in its place; the parent must be `relative`.
 */
export function LoadingBlock({
  children,
  cover = false,
  className,
  testId,
}: {
  children?: ReactNode
  cover?: boolean
  className?: string | undefined
  testId?: string
}) {
  return (
    <div
      data-kit-state="loading"
      data-testid={testId}
      className={join(
        CENTRED,
        'gap-3',
        cover ? 'bg-card/80 absolute inset-0 z-10 backdrop-blur-sm' : 'py-14',
        className
      )}
    >
      <Spinner size="7" tone="primary" className="flex-none" />
      {children != null && <p className={`text-muted-foreground ${KIT_BODY}`}>{children}</p>}
    </div>
  )
}

const LINE_INK = {
  muted: 'text-muted-foreground',
  error: 'text-red-700 dark:text-red-300',
  inherit: '',
} as const

/**
 * One line standing in for something small: a note inside a card, a list in a picker, a row's fold. A region on its own
 * (a page, a tab, a dialog's body, a table) is a panel instead. `loading` puts a small mark before the words, `small`
 * is the 12px size, `inherit` takes the ink of the words around it (on a coloured ground, where grey is too weak), and
 * `className` is placement only.
 */
export function StateLine({
  tone = 'muted',
  small = false,
  loading = false,
  as = 'p',
  className,
  role,
  testId,
  children,
}: {
  tone?: keyof typeof LINE_INK
  small?: boolean
  loading?: boolean
  as?: 'p' | 'div' | 'span' | 'li'
  className?: string | undefined
  role?: 'alert'
  testId?: string
  children: ReactNode
}) {
  const Tag = as
  const look = `${LINE_INK[tone]} ${small ? 'text-xs' : KIT_BODY}`
  return (
    <Tag
      className={join(look, loading && 'flex items-center gap-2', className)}
      role={role}
      data-testid={testId}
    >
      {loading && <Spinner size={small ? '3' : '4'} tone="primary" className="flex-none" />}
      {children}
    </Tag>
  )
}

interface PanelProps {
  title: ReactNode
  detail?: ReactNode
  action?: ReactNode
  /** False inside a card or dialog that already draws the box: the panel keeps its size and drops its border. */
  frame?: boolean
  /** Placement only. */
  className?: string | undefined
}

/** Shared body of the two panels. The words stop at a readable width; the button sits under them. */
function PanelBody({
  icon: Icon,
  ink,
  title,
  detail,
  note,
  action,
}: Pick<PanelProps, 'title' | 'detail' | 'action'> & {
  icon: LucideIcon | undefined
  ink: { icon: string; title: string }
  note?: ReactNode
}) {
  return (
    <>
      {Icon && <Icon className={`${ink.icon} mb-3 h-8 w-8 flex-none`} />}
      <p className={`${ink.title} max-w-xl text-base font-semibold`}>{title}</p>
      {detail != null && (
        <p className={`text-muted-foreground mt-1 max-w-xl ${KIT_BODY}`}>{detail}</p>
      )}
      {note != null && <p className={`${KIT_SMALL} mt-1 max-w-xl`}>{note}</p>}
      {action != null && action !== false && action !== '' && (
        <div className={`mt-3 ${KIT_BODY}`}>{action}</div>
      )}
    </>
  )
}

const PANEL = `${CENTRED} px-6 py-12`

/** A region with nothing in it: the page's icon, a title, then the detail, a note and any button. */
export function EmptyPanel({
  icon,
  note,
  frame = true,
  className,
  ...words
}: PanelProps & { icon?: LucideIcon | undefined; note?: ReactNode }) {
  return (
    <div
      data-kit-state="empty"
      className={join(
        PANEL,
        frame && 'bg-card border-border rounded-xl border border-dashed',
        className
      )}
    >
      <PanelBody
        {...words}
        icon={icon}
        note={note}
        ink={{ icon: 'text-muted-foreground', title: 'text-foreground' }}
      />
    </div>
  )
}

const ERROR_INK = 'text-red-700 dark:text-red-300'

/**
 * A region that failed: the empty panel in red. `docked` stands it at the right edge, where the side panel it replaces
 * would open. `data` renders as `data-<key>` on the outer element, a test handle.
 */
export function ErrorPanel({
  docked = false,
  frame = true,
  className,
  role,
  data,
  ...words
}: PanelProps & {
  docked?: boolean
  role?: 'alert'
  data?: Readonly<Record<string, string | true>>
}) {
  const handles = Object.fromEntries(
    Object.entries(data ?? {}).map(([key, value]) => [`data-${key}`, String(value)])
  )
  return (
    <div
      data-kit-state="error"
      className={join(
        PANEL,
        frame && 'bg-card rounded-xl border border-red-300 dark:border-red-800',
        docked && 'fixed inset-y-0 right-0 z-50 m-4 max-w-md',
        className
      )}
      role={role}
      {...handles}
    >
      <PanelBody {...words} icon={AlertTriangle} ink={{ icon: ERROR_INK, title: ERROR_INK }} />
    </div>
  )
}

// KEPT — deliberately NOT deleted by kindred#2379, despite that issue naming
// this exact line: `role="status"` is not an AT announcement here (no AT
// users, per frontend/CLAUDE.md), it is the query handle `ProtectedRoute`,
// `AdminRoute`, and `RequirePermission`'s tests use for "still loading" — see
// this file's own regression test (kindred#2348) and its comment.
export const FullPageSpinner = () => (
  <div className="flex min-h-screen items-center justify-center" role="status">
    <Spinner size="12" tone="primary" />
  </div>
)

// Loading skeleton component for route transitions
export function PageSkeleton() {
  return (
    <div className="animate-pulse space-y-6 p-6">
      {/* Header skeleton */}
      <Card pad="6">
        <div className="flex items-center gap-4">
          <div className="bg-muted h-12 w-12 rounded-xl" />
          <div className="flex-1 space-y-2">
            <div className="bg-muted h-6 w-48 rounded-lg" />
            <div className="bg-muted h-4 w-32 rounded-lg" />
          </div>
        </div>
      </Card>
      {/* Content skeleton */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {[...Array(8)].map((_, i) => (
          <Card key={i} pad="4" className="space-y-3">
            <div className="bg-muted h-5 w-3/4 rounded-lg" />
            <div className="bg-muted h-4 w-1/2 rounded-lg" />
            <div className="space-y-2">
              <div className="bg-muted h-3 rounded-lg" />
              <div className="bg-muted h-3 w-5/6 rounded-lg" />
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}
