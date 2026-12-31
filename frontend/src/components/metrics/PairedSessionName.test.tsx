import { render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'

import { setSessionNames } from '../../utils/sessionNameBook'
import { uncomparedRows } from '../../utils/sessionPairing'
import { PairedSessionName } from './PairedSessionName'

afterEach(() => setSessionNames([]))

it('calls a camp session by the name staff gave it, as the chart above the table does', () => {
  setSessionNames([
    {
      year: 2028,
      cm_id: 1,
      name: 'Session 2',
      session_type: 'main',
      parent_id: 0,
      short_name: 'Session Two',
      tiny_name: '',
    },
  ])
  const [row] = uncomparedRows(
    [{ session_cm_id: 1, session_name: 'Session 2', session_type: 'main' }],
    2028
  )
  const { container } = render(<PairedSessionName row={row!} year={2028} />)
  expect(container.textContent).toBe('Session Two')
})
