import { useState } from 'react'

/**
 * A box's text while it is edited, which follows the URL's value when that changes from elsewhere
 * (Back, a pasted link): React's reset-state-on-prop-change, in render. A `key` would remount the box
 * and drop focus on every commit.
 */
export function useDraftText(value: string): [string, (text: string) => void] {
  const [text, setText] = useState(value)
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    setText(value)
  }
  return [text, setText]
}
