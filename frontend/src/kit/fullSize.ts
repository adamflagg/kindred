/**
 * Read a fixed box's size as it is with the whole page beside it. A box that stands near the right edge has its words
 * wrapped into what is left there, so measured in place it is too narrow and too tall. Call it before the paint.
 */
export function atFullSize<T>(box: HTMLElement, read: (box: HTMLElement) => T): T {
  const { left } = box.style
  box.style.left = '0px'
  const size = read(box)
  // Back as React wrote it: a place that comes out the same is not written again.
  box.style.left = left
  return size
}
