/**
 * The page's own width, for keeping a floating box on it. `innerWidth` counts the strip kept for the scrollbar
 * (`scrollbar-gutter`), which cuts off what stands on it, and `clientWidth` counts it too while the page is short.
 * jsdom reports 0.
 */
export function pageWidth(): number {
  return document.documentElement.getBoundingClientRect().width || window.innerWidth
}
