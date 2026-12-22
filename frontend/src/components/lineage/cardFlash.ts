/** Finds a session's card in the book, and flashes it. */
export function cardOf(root: ParentNode, id: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`article[data-key="${CSS.escape(id)}"]`)
}

/** Amber while the session still asks for something, else green. */
export function flashCard(card: HTMLElement, due: boolean): void {
  // jsdom has none.
  if (typeof card.animate !== 'function') return
  const glow = due ? 'var(--color-amber-500) 55%' : 'var(--color-forest-400) 45%'
  card.animate([{ boxShadow: `0 0 0 7px color-mix(in oklab, ${glow}, transparent)` }, {}], {
    duration: 950,
    easing: 'ease-out',
  })
}
