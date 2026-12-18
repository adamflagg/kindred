import { User } from 'lucide-react'

import { Avatar, AvatarMini, InitialTile, type InitialTileSize } from '../Avatar'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Registry file: specimens are functions returning elements, no className, no network.

const tile = (
  id: string,
  size: InitialTileSize,
  origin: string,
  nearest: string[],
  note: string
): KitEntry => ({
  id,
  family: 'avatar',
  export: 'InitialTile',
  variant: size,
  status: 'provisional',
  origin: [origin],
  nearest,
  note,
  specimen: () => (
    <InitialTile size={size} toneClass="bg-sky-500">
      E
    </InitialTile>
  ),
})

export const entries: KitEntry[] = [
  {
    id: 'avatar.user',
    family: 'avatar',
    export: 'Avatar',
    variant: 'user',
    status: 'provisional',
    origin: ['frontend/src/components/admin/users/UserAvatar.tsx'],
    nearest: ['avatar.nav-bar'],
    note: 'round, hash tone, px size, falls back on load error',
    specimen: () => (
      <Avatar variant="user" src="" alt="" fallback="E" toneClass="bg-sky-100 text-sky-700" />
    ),
  },
  {
    id: 'avatar.nav-bar',
    family: 'avatar',
    export: 'Avatar',
    variant: 'navBar',
    status: 'provisional',
    origin: ['frontend/src/layouts/AppLayout.tsx'],
    nearest: ['avatar.nav-menu', 'avatar.user'],
    note: 'white-on-forest rounded-xl, icon fallback',
    specimen: () => <Avatar variant="navBar" src="" alt="Emma Johnson" fallback={<User />} />,
  },
  {
    id: 'avatar.nav-menu',
    family: 'avatar',
    export: 'Avatar',
    variant: 'navMenu',
    status: 'provisional',
    origin: ['frontend/src/layouts/AppLayout.tsx'],
    nearest: ['avatar.nav-bar'],
    note: 'primary/10 tint, h-10',
    specimen: () => <Avatar variant="navMenu" src="" alt="Emma Johnson" fallback={<User />} />,
  },
  tile(
    'avatar.tile-hero',
    'hero',
    'frontend/src/components/camper/HeroHeader.tsx',
    ['avatar.tile-panel-hero'],
    'h-20 → sm:h-24, ring-4'
  ),
  tile(
    'avatar.tile-panel-hero',
    'panelHero',
    'frontend/src/components/CamperDetailsPanel.tsx',
    ['avatar.tile-hero'],
    'same as hero at h-16, text-2xl, no sm step'
  ),
  tile(
    'avatar.tile-panel-head',
    'panelHead',
    'frontend/src/components/CamperDetailsPanel.tsx',
    ['avatar.tile-panel-hero'],
    'h-12 rounded-xl ring-2'
  ),
  tile(
    'avatar.tile-sibling',
    'sibling',
    'frontend/src/components/camper/SiblingsPanel.tsx',
    ['avatar.tile-sibling-sm'],
    'h-10, no shadow'
  ),
  tile(
    'avatar.tile-sibling-sm',
    'siblingSm',
    'frontend/src/components/CamperDetailsPanel.tsx',
    ['avatar.tile-sibling'],
    'h-8 rounded-lg shadow-sm'
  ),
  {
    id: 'avatar.mini',
    family: 'avatar',
    export: 'AvatarMini',
    status: 'provisional',
    origin: ['frontend/src/components/GroupDragOverlay.tsx'],
    nearest: ['avatar.user'],
    note: 'h-6 muted circle, border-2',
    specimen: () => <AvatarMini title="Liam Garcia">L</AvatarMini>,
  },
]
export const captured: readonly KitFamily[] = []
