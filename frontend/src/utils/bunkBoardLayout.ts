/**
 * Layout helpers for the bunk board.
 *
 * The camper detail panel is a plain `fixed right-0` slide-in overlay: opening
 * it never moves the board (no reflow, no column drop), so staff keep the bunk
 * they're working on in place. The only board-layout concern left here is
 * clearing the fixed friend-groups hub / action bar overlays (#1630).
 */

/**
 * Returns the bottom-padding class for the bunk board scroll container so
 * that fixed overlays (friend-groups hub button, lock-group action bar) never
 * occlude the last bunk's bottom row (#1630).
 *
 * LockGroupsHub: fixed left-4, ~40px tall, sits at `bottom-4` normally or
 *   `bottom-[72px]` when the action bar is also present.
 * LockGroupActionBar: a box at the bottom middle (`bottom-4`), 48px tall, so its top is at 64px.
 *
 * When the action bar is visible the hub shifts up to 72px,
 * so the combined clearance needed is ~72 + 44 = ~116px → use pb-32 (8rem).
 * When only the hub is visible the needed clearance is ~40 + 16 = ~56px →
 * use pb-20 (5rem) for comfortable headroom.
 *
 * @param isHubVisible  - true when LockGroupsHub is rendered (draft mode + manage)
 * @param isActionBarVisible - true when LockGroupActionBar has pending campers
 */
export function getBoardBottomPaddingClass(
  isHubVisible: boolean,
  isActionBarVisible: boolean
): string {
  if (isActionBarVisible) {
    // The box's top is at 64px and the hub stands over it at 72px: need ~128px clearance.
    return 'pb-32'
  }
  if (isHubVisible) {
    // Hub button at bottom-4: need ~80px clearance.
    return 'pb-20'
  }
  return ''
}
