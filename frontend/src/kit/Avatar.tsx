import { useState, type ReactNode } from 'react'

/**
 * Avatars. PROVISIONAL (kit capture 13): captured as-is from admin/users/UserAvatar.tsx (user),
 * layouts/AppLayout.tsx (navBar, navMenu), camper/HeroHeader.tsx, CamperDetailsPanel.tsx and
 * camper/SiblingsPanel.tsx (InitialTile), and GroupDragOverlay.tsx (AvatarMini). Tone maps,
 * initials and photo URLs stay in the modules and come in as props.
 */

export type AvatarVariant = 'user' | 'navBar' | 'navMenu'

const FRAME: Record<'navBar' | 'navMenu', string> = {
  navBar:
    'flex h-8 w-8 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/30 bg-white/20',
  navMenu:
    'bg-primary/10 border-primary/20 flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl border',
}

export function Avatar({
  variant,
  src,
  alt,
  fallback,
  toneClass = '',
  size = 28,
  testId,
}: {
  readonly variant: AvatarVariant
  /** '' = no photo */
  readonly src: string
  readonly alt: string
  readonly fallback: ReactNode
  /** 'user' only: colour classes while the fallback shows */
  readonly toneClass?: string
  /** 'user' only: px box */
  readonly size?: number
  readonly testId?: string | undefined
}) {
  // Keyed by URL: a new photo gets its own chance to load ('user' only).
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (variant === 'user') {
    const photo = src !== '' && src !== failedSrc
    return (
      <span
        data-testid={testId}
        style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
        className={`flex flex-shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold ${
          photo ? '' : toneClass
        }`}
      >
        {photo ? (
          <img
            src={src}
            alt={alt}
            className="h-full w-full object-cover"
            onError={() => setFailedSrc(src)}
          />
        ) : (
          fallback
        )}
      </span>
    )
  }

  return (
    <div data-testid={testId} className={FRAME[variant]}>
      {src !== '' ? <img src={src} alt={alt} className="h-full w-full object-cover" /> : fallback}
    </div>
  )
}

export type InitialTileSize = 'hero' | 'panelHero' | 'panelHead' | 'sibling' | 'siblingSm'

const TILE: Record<InitialTileSize, { box: (tone: string) => string; letter: string }> = {
  hero: {
    box: (t) =>
      `h-20 w-20 rounded-2xl sm:h-24 sm:w-24 ${t} flex flex-shrink-0 items-center justify-center shadow-lg ring-4 ring-white/20`,
    letter: 'font-display text-3xl font-bold text-white sm:text-4xl',
  },
  panelHero: {
    box: (t) =>
      `h-16 w-16 rounded-2xl ${t} flex flex-shrink-0 items-center justify-center shadow-lg ring-4 ring-white/20`,
    letter: 'font-display text-2xl font-bold text-white',
  },
  panelHead: {
    box: (t) =>
      `h-12 w-12 rounded-xl ${t} flex flex-shrink-0 items-center justify-center shadow-lg ring-2 ring-white/20`,
    letter: 'font-display text-lg font-bold text-white',
  },
  sibling: {
    box: (t) => `h-10 w-10 rounded-xl ${t} flex flex-shrink-0 items-center justify-center`,
    letter: 'font-display text-sm font-bold text-white',
  },
  siblingSm: {
    box: (t) => `h-8 w-8 rounded-lg ${t} flex flex-shrink-0 items-center justify-center shadow-sm`,
    letter: 'font-display text-xs font-bold text-white',
  },
}

export function InitialTile({
  size,
  toneClass,
  children,
}: {
  readonly size: InitialTileSize
  readonly toneClass: string
  readonly children: ReactNode
}) {
  const t = TILE[size]
  return (
    <div className={t.box(toneClass)}>
      <span className={t.letter}>{children}</span>
    </div>
  )
}

export function AvatarMini({
  title,
  children,
}: {
  readonly title?: string | undefined
  readonly children: ReactNode
}) {
  return (
    <div
      title={title}
      className="bg-muted border-background flex h-6 w-6 items-center justify-center rounded-full border-2 text-xs font-medium shadow-sm"
    >
      {children}
    </div>
  )
}
