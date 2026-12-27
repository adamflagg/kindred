/**
 * The app's sticky header (AppLayout's green bar) at a given height, for a page drawn without its layout. jsdom lays
 * nothing out, so the height is what `useAppChromeHeight` reads. Returns the clean-up.
 */
export function standInAppHeader(height: number): () => void {
  const el = document.createElement('div')
  el.setAttribute('data-app-chrome', '')
  el.style.position = 'sticky'
  el.getBoundingClientRect = () => ({ height }) as DOMRect
  document.body.prepend(el)
  return () => el.remove()
}
